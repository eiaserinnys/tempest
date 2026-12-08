import { randomUUID } from 'node:crypto';
import { isSceneOp, sceneOpArgs, type Conflict, type Op, type Rational, type SceneOpName } from '@tempest/contracts';
import { compare, OpError, seconds, selectFrame } from '@tempest/edit-doc';
import type { Database } from '../db.js';
import { enqueue, latestJob } from './jobs-queue.js';

export type SceneRow = { id: string; media_id: string; in_num: number; in_den: number; out_num: number; out_den: number; in_sec: number; len_sec: number; label: string | null; tags: string; by: string; clip_key: string | null; thumb_key: string | null; detected_by: string | null; rev: number; liked: number };
export type SceneInverse = Record<string, SceneRow | null>;
type Fields = { in_t: Rational; out_t: Rational; label: string | null; tags: string[] };

export const findScene = (db: Database, id: string) => db.prepare('SELECT * FROM scenes WHERE id = ?').get(id) as SceneRow | undefined;
export const inT = (row: SceneRow): Rational => ({ num: row.in_num, den: row.in_den });
export const outT = (row: SceneRow): Rational => ({ num: row.out_num, den: row.out_den });
export function sceneView(row: SceneRow) {
  return { id: row.id, media: row.media_id, rev: row.rev, in_t: inT(row), out_t: outT(row), label: row.label, tags: JSON.parse(row.tags) as string[], by: row.by, clip_key: row.clip_key, thumb_key: row.thumb_key, detected_by: row.detected_by, liked: row.liked === 1 };
}

export function sourceTiming(db: Database, mediaId: string) {
  const media = db.prepare('SELECT proxy, probe FROM media WHERE id = ?').get(mediaId) as { proxy: string | null; probe: string | null } | undefined;
  const source = JSON.parse(media?.proxy ?? media?.probe ?? '{}') as { fps_num?: number | null; fps_den?: number | null; frames?: number | null; duration?: number | null };
  const { fps_num: num, fps_den: den } = source;
  return num && den ? { fps: { num, den }, frames: source.frames ?? Math.round((source.duration ?? 0) * num / den) } : undefined;
}
export const frameRange = (fps: Rational, inFrame: number, outFrame: number) => ({ in_t: { num: inFrame * fps.den, den: fps.num }, out_t: { num: outFrame * fps.den, den: fps.num } });
export function enqueueSceneClip(db: Database, now: number, row: SceneRow, priority = 5) {
  const timing = sourceTiming(db, row.media_id); const after = latestJob(db, row.media_id, 'proxy');
  if (!timing || !after) return;
  const source = { mode: 'cfr' as const, fps: timing.fps };
  enqueue(db, now, 'scene_clip', row.media_id, after.id, { priority, args: { scene_id: row.id, scene_rev: row.rev, in_frame: selectFrame(source, inT(row)), out_frame: selectFrame(source, outT(row)) } });
}
function carryPendingClip(db: Database, sceneId: string, from: number, to: number) {
  db.prepare("UPDATE jobs SET args = json_set(args, '$.scene_rev', ?) WHERE kind = 'scene_clip' AND status IN ('queued', 'running') AND json_extract(args, '$.scene_id') = ? AND json_extract(args, '$.scene_rev') = ?").run(to, sceneId, from);
}

export function writeScene(db: Database, row: SceneRow) {
  const sec = { in_sec: seconds(inT(row)), len_sec: seconds(outT(row)) - seconds(inT(row)) };
  db.prepare(`INSERT INTO scenes (id, media_id, in_num, in_den, out_num, out_den, in_sec, len_sec, label, tags, by, clip_key, thumb_key, detected_by, rev, liked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET in_num = excluded.in_num, in_den = excluded.in_den, out_num = excluded.out_num, out_den = excluded.out_den, in_sec = excluded.in_sec, len_sec = excluded.len_sec, label = excluded.label, tags = excluded.tags, by = excluded.by, clip_key = excluded.clip_key, thumb_key = excluded.thumb_key, rev = excluded.rev, liked = excluded.liked`)
    .run(row.id, row.media_id, row.in_num, row.in_den, row.out_num, row.out_den, sec.in_sec, sec.len_sec, row.label, row.tags, row.by, row.clip_key, row.thumb_key, row.detected_by, row.rev, row.liked);
}
export function newScene(mediaId: string, id: string, fields: Fields, by: string, detectedBy: string | null): SceneRow {
  return { id, media_id: mediaId, in_num: fields.in_t.num, in_den: fields.in_t.den, out_num: fields.out_t.num, out_den: fields.out_t.den, in_sec: 0, len_sec: 0, label: fields.label, tags: JSON.stringify(fields.tags), by, clip_key: null, thumb_key: null, detected_by: detectedBy, rev: 1, liked: 0 };
}
const sameBounds = (a: SceneRow, b: SceneRow) => compare(inT(a), inT(b)) === 0 && compare(outT(a), outT(b)) === 0;
const unclipped = (row: SceneRow): SceneRow => ({ ...row, clip_key: null, thumb_key: null });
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
  const save = (before: SceneRow, next: SceneRow) => {
    const moved = !sameBounds(before, next); const rev = before.rev + 1;
    writeScene(db, { ...(moved ? unclipped(next) : next), by, rev });
    if (moved) clips.add(before.id); else carryPendingClip(db, before.id, before.rev, rev);
  };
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
        checkBounds({ in_t: inT(next), out_t: outT(next) }); save(row, next);
      } else if (name === 'scene.split') {
        const row = target(op.target_id); const at = args.at_t as Rational;
        if (compare(at, inT(row)) <= 0 || compare(at, outT(row)) >= 0) throw new OpError('split point must be inside the scene');
        const id = `s_${randomUUID()}`; remember(id);
        save(row, { ...row, out_num: at.num, out_den: at.den });
        writeScene(db, { ...newScene(row.media_id, id, { in_t: at, out_t: outT(row), label: row.label, tags: JSON.parse(row.tags) }, by, row.detected_by), liked: row.liked });
        clips.add(id);
      } else if (name === 'scene.merge') {
        const row = target(op.target_id); const other = target(args.other_id as string);
        if (other.id === row.id || other.media_id !== row.media_id) throw new OpError('merge needs another scene of the same media');
        const first = compare(inT(row), inT(other)) <= 0 ? row : other; const last = compare(outT(row), outT(other)) >= 0 ? row : other;
        save(row, { ...row, in_num: first.in_num, in_den: first.in_den, out_num: last.out_num, out_den: last.out_den, liked: row.liked || other.liked });
        db.prepare('DELETE FROM scenes WHERE id = ?').run(other.id); clips.delete(other.id);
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
    const rev = Math.max(current?.rev ?? 0, before.rev) + 1;
    const kept = { ...before, rev, liked: current?.liked ?? before.liked ?? 0 };
    if (current && sameBounds(current, before)) {
      writeScene(db, { ...kept, clip_key: current.clip_key, thumb_key: current.thumb_key });
      carryPendingClip(db, id, current.rev, rev);
    } else {
      const restored = unclipped(kept);
      writeScene(db, restored); enqueueSceneClip(db, now, restored);
    }
  }
  return redo;
}
