import { randomUUID } from 'node:crypto';
import { isSceneOp, sceneOpArgs, type Conflict, type Op, type Rational, type SceneOpName } from '@tempest/contracts';
import { compare, OpError, seconds, selectFrame } from '@tempest/edit-doc';
import type { Database } from '../db.js';
import { enqueue, latestJob } from './jobs-queue.js';

export type SceneRow = { id: string; media_id: string; in_num: number; in_den: number; out_num: number; out_den: number; in_sec: number; len_sec: number; label: string | null; tags: string; by: string; clip_key: string | null; thumb_key: string | null; detected_by: string | null; rev: number };
export type SceneInverse = Record<string, SceneRow | null>;
type Fields = { in_t: Rational; out_t: Rational; label: string | null; tags: string[] };

export const findScene = (db: Database, id: string) => db.prepare('SELECT * FROM scenes WHERE id = ?').get(id) as SceneRow | undefined;
export const inT = (row: SceneRow): Rational => ({ num: row.in_num, den: row.in_den });
export const outT = (row: SceneRow): Rational => ({ num: row.out_num, den: row.out_den });
export function sceneView(row: SceneRow) {
  return { id: row.id, media: row.media_id, rev: row.rev, in_t: inT(row), out_t: outT(row), label: row.label, tags: JSON.parse(row.tags) as string[], by: row.by, clip_key: row.clip_key, thumb_key: row.thumb_key, detected_by: row.detected_by };
}

function proxyFps(db: Database, mediaId: string) {
  const media = db.prepare('SELECT proxy, probe FROM media WHERE id = ?').get(mediaId) as { proxy: string | null; probe: string | null } | undefined;
  const proxy = media?.proxy ? JSON.parse(media.proxy) : null; const probe = media?.probe ? JSON.parse(media.probe) : null;
  const num = proxy?.fps_num ?? probe?.fps_num; const den = proxy?.fps_den ?? probe?.fps_den;
  return num && den ? { num, den } : undefined;
}
export function enqueueSceneClip(db: Database, now: number, row: SceneRow, priority = 5) {
  const fps = proxyFps(db, row.media_id); const after = latestJob(db, row.media_id, 'scene_detect') ?? latestJob(db, row.media_id, 'proxy');
  if (!fps || !after) return;
  const source = { mode: 'cfr' as const, fps };
  enqueue(db, now, 'scene_clip', row.media_id, after.id, { priority, args: { scene_id: row.id, in_frame: selectFrame(source, inT(row)), out_frame: selectFrame(source, outT(row)) } });
}

export function writeScene(db: Database, row: SceneRow) {
  const sec = { in_sec: seconds(inT(row)), len_sec: seconds(outT(row)) - seconds(inT(row)) };
  db.prepare(`INSERT INTO scenes (id, media_id, in_num, in_den, out_num, out_den, in_sec, len_sec, label, tags, by, clip_key, thumb_key, detected_by, rev) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET in_num = excluded.in_num, in_den = excluded.in_den, out_num = excluded.out_num, out_den = excluded.out_den, in_sec = excluded.in_sec, len_sec = excluded.len_sec, label = excluded.label, tags = excluded.tags, clip_key = excluded.clip_key, thumb_key = excluded.thumb_key, rev = excluded.rev`)
    .run(row.id, row.media_id, row.in_num, row.in_den, row.out_num, row.out_den, sec.in_sec, sec.len_sec, row.label, row.tags, row.by, row.clip_key, row.thumb_key, row.detected_by, row.rev);
}
export function newScene(mediaId: string, id: string, fields: Fields, by: string, detectedBy: string | null): SceneRow {
  return { id, media_id: mediaId, in_num: fields.in_t.num, in_den: fields.in_t.den, out_num: fields.out_t.num, out_den: fields.out_t.den, in_sec: 0, len_sec: 0, label: fields.label, tags: JSON.stringify(fields.tags), by, clip_key: null, thumb_key: null, detected_by: detectedBy, rev: 1 };
}
const sameBounds = (a: SceneRow, b: SceneRow) => compare(inT(a), inT(b)) === 0 && compare(outT(a), outT(b)) === 0;
function checkBounds(fields: { in_t: Rational; out_t: Rational }) {
  if (fields.in_t.num < 0 || compare(fields.out_t, fields.in_t) <= 0) throw new OpError('scene out_t must follow in_t');
}

export function checkSceneRevs(db: Database, ops: Op[]): Conflict[] {
  const created = new Set<string>();
  return ops.flatMap((op, op_index) => {
    const conflict = sceneRevConflict(db, op, op_index, created);
    if (op.op === 'scene.create') created.add(String((op.args as { id?: unknown } | undefined)?.id));
    return conflict;
  });
}

function sceneRevConflict(db: Database, op: Op, op_index: number, created: Set<string>): Conflict[] {
  if (!isSceneOp(op.op) || op.target_id === undefined) return [];
  const row = findScene(db, op.target_id); const current_rev = row?.rev ?? null;
  if (!row && created.has(op.target_id)) return [];
  if (row && (op.expected_rev === undefined || op.expected_rev === current_rev)) return [];
  return [{ op_index, target_id: op.target_id, expected_rev: op.expected_rev ?? null, current_rev, current: row ? sceneView(row) : null }];
}

export function applySceneOps(db: Database, now: number, ops: { op: Op; index: number }[], by: string) {
  const inverse: SceneInverse = {}; const clips = new Set<string>();
  const remember = (id: string) => { if (!(id in inverse)) inverse[id] = findScene(db, id) ?? null; };
  const target = (id: string | undefined) => { const row = id ? findScene(db, id) : undefined; if (!row) throw new OpError(`scene not found: ${id}`); remember(row.id); return row; };
  const save = (row: SceneRow, bump = true) => { writeScene(db, { ...row, rev: bump ? row.rev + 1 : row.rev }); };
  for (const { op, index } of ops) {
    const name = op.op as SceneOpName; const parsed = sceneOpArgs[name].safeParse(op.args ?? {});
    try {
      if (!parsed.success) throw new OpError(parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join(', '));
      const args = parsed.data as Record<string, unknown> & Partial<Fields>;
      if (name === 'scene.create') {
        const id = args.id as string; const media = args.media as string;
        if (!db.prepare('SELECT id FROM media WHERE id = ?').get(media)) throw new OpError(`media not found: ${media}`);
        if (findScene(db, id)) throw new OpError(`scene already exists: ${id}`);
        checkBounds(args as Fields); remember(id);
        writeScene(db, newScene(media, id, { in_t: args.in_t!, out_t: args.out_t!, label: args.label ?? null, tags: args.tags ?? [] }, by, null)); clips.add(id);
      } else if (name === 'scene.update' || name === 'scene.label') {
        const row = target(op.target_id); const next = { ...row };
        if (args.in_t) { next.in_num = args.in_t.num; next.in_den = args.in_t.den; }
        if (args.out_t) { next.out_num = args.out_t.num; next.out_den = args.out_t.den; }
        if (args.label !== undefined) next.label = args.label; if (args.tags) next.tags = JSON.stringify(args.tags);
        checkBounds({ in_t: inT(next), out_t: outT(next) }); save(next);
        if (!sameBounds(row, next)) clips.add(row.id);
      } else if (name === 'scene.split') {
        const row = target(op.target_id); const at = args.at_t as Rational;
        if (compare(at, inT(row)) <= 0 || compare(at, outT(row)) >= 0) throw new OpError('split point must be inside the scene');
        const id = `s_${randomUUID()}`; remember(id);
        save({ ...row, out_num: at.num, out_den: at.den });
        writeScene(db, newScene(row.media_id, id, { in_t: at, out_t: outT(row), label: row.label, tags: JSON.parse(row.tags) }, by, row.detected_by));
        clips.add(row.id); clips.add(id);
      } else if (name === 'scene.merge') {
        const row = target(op.target_id); const other = target(args.other_id as string);
        if (other.id === row.id || other.media_id !== row.media_id) throw new OpError('merge needs another scene of the same media');
        const first = compare(inT(row), inT(other)) <= 0 ? row : other; const last = compare(outT(row), outT(other)) >= 0 ? row : other;
        save({ ...row, in_num: first.in_num, in_den: first.in_den, out_num: last.out_num, out_den: last.out_den });
        db.prepare('DELETE FROM scenes WHERE id = ?').run(other.id); clips.delete(other.id); clips.add(row.id);
      } else {
        const row = target(op.target_id); db.prepare('DELETE FROM scenes WHERE id = ?').run(row.id); clips.delete(row.id);
      }
    } catch (error) {
      if (error instanceof OpError) throw new OpError(`${name}: ${error.message}`, index);
      throw error;
    }
  }
  for (const id of clips) { const row = findScene(db, id); if (row) enqueueSceneClip(db, now, row); }
  return { inverse, touched: Object.keys(inverse).map((id) => `scene:${id}`) };
}

export function restoreScenes(db: Database, now: number, inverse: SceneInverse) {
  const redo: SceneInverse = {};
  for (const [id, before] of Object.entries(inverse)) {
    const current = findScene(db, id) ?? null; redo[id] = current;
    if (!before) { if (current) db.prepare('DELETE FROM scenes WHERE id = ?').run(id); continue; }
    const restored = { ...before, rev: Math.max(current?.rev ?? 0, before.rev) + 1 };
    writeScene(db, restored);
    if (!current || !sameBounds(current, restored)) enqueueSceneClip(db, now, restored);
  }
  return redo;
}
