import { randomUUID } from 'node:crypto';
import { editDoc, type EditDoc, type ProjectKind } from '@tempest/contracts';
import type { Inverse, OpContext } from '@tempest/edit-doc';
import type { Database } from '../db.js';
import { HttpError } from './context.js';
import { listKinds } from './kind-store.js';
import { findScene, inT, outT, type SceneInverse } from './scene-store.js';

export const MAX_DOC_BYTES = 1024 * 1024;
export const KEPT_INVERSES = 200;
export type ProjectRow = { id: string; category_id: string; kind: string; title: string; status: string; hold: number };
export type BatchRow = { seq: number; project_id: string; batch_id: string; kind: 'apply' | 'undo' | 'redo' | 'checkpoint'; name: string | null; version: number; ops: string; inverse: string | null; touched: string; undo_of: string | null; undone_by: string | null; by: string; at: string };
export type StoredInverse = { doc: Inverse; scenes: SceneInverse };

export const findProject = (db: Database, id: string) => db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;

export function projectRows<T extends Record<string, unknown>>(db: Database, rows: T[]) {
  const kinds = listKinds(db);
  const stored = db.prepare("SELECT json_extract(json, '$.sequence') AS sequence FROM edit_docs WHERE project_id = ?");
  return rows.map((row) => {
    const doc = stored.get(row.id as string) as { sequence: string } | undefined;
    const { w, h, fps, out_fps } = doc ? JSON.parse(doc.sequence) as ProjectKind['sequence'] : kinds.find((kind) => kind.id === row.kind)!.sequence;
    return { ...row, sequence: { w, h, fps, out_fps } };
  });
}

export function emptyDoc(preset: ProjectKind['sequence']): EditDoc {
  return {
    schema: 'edit/3', sequence: { ...structuredClone(preset), length: 0 }, markers: { beat_grid: null, list: [] }, cuts: [], cells: [], slates: [], text_slots: {}, texts: { EN: [], KO: [] },
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [],
  };
}

export function loadDoc(db: Database, project: ProjectRow) {
  const row = db.prepare('SELECT version, unit_version, json FROM edit_docs WHERE project_id = ?').get(project.id) as { version: number; unit_version: number; json: string } | undefined;
  if (row) return { version: row.version, unitVersion: row.unit_version, doc: editDoc.parse(JSON.parse(row.json)) };
  const doc = emptyDoc(listKinds(db).find((kind) => kind.id === project.kind)!.sequence);
  db.prepare('INSERT INTO edit_docs (project_id, version, json) VALUES (?, 0, ?)').run(project.id, JSON.stringify(doc));
  return { version: 0, unitVersion: 0, doc };
}

export function saveDoc(db: Database, projectId: string, version: number, doc: EditDoc) {
  const json = JSON.stringify(doc);
  if (Buffer.byteLength(json) > MAX_DOC_BYTES) throw new HttpError(413, { error: `Edit document exceeds ${MAX_DOC_BYTES} bytes` });
  db.prepare('UPDATE edit_docs SET version = ?, json = ? WHERE project_id = ?').run(version, json, projectId);
}

export function docView(project: ProjectRow, version: number, doc: EditDoc) {
  const hold = Boolean(project.hold);
  return { version, hold, doc: { ...doc, project: { id: project.id, category: project.category_id, kind: project.kind, title: project.title, version, hold } } };
}

export function opContext(db: Database): OpContext {
  const media = (id: string) => db.prepare('SELECT probe, music FROM media WHERE id = ?').get(id) as { probe: string | null; music: string | null } | undefined;
  return {
    media: (id) => { const row = media(id); return row ? { duration: row.probe ? (JSON.parse(row.probe) as { duration?: number }).duration ?? null : null } : undefined; },
    scene: (id) => { const row = findScene(db, id); return row ? { media: row.media_id, in_t: inT(row), out_t: outT(row) } : undefined; },
    music: (id) => { const row = media(id); return row?.music ? JSON.parse(row.music) as { bpm: number; offset: number } : undefined; },
  };
}

export function recordBatch(db: Database, row: Omit<BatchRow, 'seq' | 'undone_by' | 'name'> & { name?: string | null }) {
  db.prepare('INSERT INTO batches (project_id, batch_id, kind, name, version, ops, inverse, touched, undo_of, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.project_id, row.batch_id, row.kind, row.name ?? null, row.version, row.ops, row.inverse, row.touched, row.undo_of, row.by, row.at);
  db.prepare(`UPDATE batches SET inverse = NULL WHERE project_id = ? AND inverse IS NOT NULL AND seq NOT IN
    (SELECT seq FROM batches WHERE project_id = ? AND inverse IS NOT NULL ORDER BY seq DESC LIMIT ?)`).run(row.project_id, row.project_id, KEPT_INVERSES);
}
export const newBatchId = () => `b_${randomUUID()}`;
