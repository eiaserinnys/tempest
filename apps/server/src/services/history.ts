import { applyInverse, commit } from '@tempest/edit-doc';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import { HttpError, readers, transaction, writers, type Services } from './context.js';
import { findProject, loadDoc, newBatchId, recordBatch, saveDoc, type BatchRow, type ProjectRow, type StoredInverse } from './doc-store.js';
import { lastJobRowid, notifyNewJobs } from './docs.js';
import { ok, operation } from './operation.js';
import { restoreScenes } from './scene-store.js';
import { actorOf, canSeeProject } from './visibility.js';

const id = z.string().min(1);
const undoable = (row: BatchRow) => (row.kind === 'apply' || row.kind === 'redo') && row.undone_by === null && row.inverse !== null;
function view(row: BatchRow) {
  return { batch_id: row.batch_id, kind: row.kind, name: row.name, version: row.version, by: row.by, at: row.at, op_count: (JSON.parse(row.ops) as unknown[]).length, undoable: undoable(row), undo_of: row.undo_of, undone_by: row.undone_by };
}
const rows = ({ db }: Services, projectId: string, where: string, ...params: (string | number)[]) => db.prepare(`SELECT * FROM batches WHERE project_id = ? ${where}`).all(projectId, ...params) as BatchRow[];

function revert(services: Services, project: ProjectRow, target: BatchRow, kind: 'undo' | 'redo', by: string) {
  const { db, events, now } = services; const since = lastJobRowid(services);
  const result = transaction(db, () => {
    const current = loadDoc(db, project); const stored = JSON.parse(target.inverse!) as StoredInverse;
    const { doc, inverse, touched } = commit(current.doc, applyInverse(current.doc, stored.doc));
    const scenes = restoreScenes(db, now(), stored.scenes);
    const version = current.version + 1; const batchId = newBatchId(); saveDoc(db, project.id, version, doc);
    recordBatch(db, { project_id: project.id, batch_id: batchId, kind, version, ops: '[]', inverse: JSON.stringify({ doc: inverse, scenes } satisfies StoredInverse), touched: JSON.stringify([...touched, ...Object.keys(scenes).map((sceneId) => `scene:${sceneId}`)]), undo_of: target.batch_id, by, at: new Date(now()).toISOString() });
    db.prepare('UPDATE batches SET undone_by = ? WHERE seq = ?').run(batchId, target.seq);
    return { version, batch_id: batchId, [kind === 'undo' ? 'undone' : 'redone']: target.batch_id };
  });
  events.publish(project.id, { type: 'doc', version: result.version, batch_id: result.batch_id, by }); notifyNewJobs(services, since);
  return result;
}
function writable({ db }: Services, projectId: string, principal: Principal) {
  const project = findProject(db, projectId);
  if (!project) throw new HttpError(404, { error: 'Not found' });
  if (project.hold && 'role' in principal && principal.role === 'agent') throw new HttpError(409, { held: true, error: 'Project is on hold for agent writes' });
  return project;
}

export const historyOperations = [
  operation({
    tool: { name: 'history_list', description: '프로젝트의 묶음 이력을 최근 것부터 돌려준다.' },
    route: { method: 'GET', url: '/api/projects/:project_id/history' }, roles: readers.roles,
    input: z.object({ project_id: id, limit: z.coerce.number().int().positive().max(5000).default(500) }),
    run: (services, principal, input) => {
      if (!findProject(services.db, input.project_id) || !canSeeProject(services.db, principal, input.project_id)) throw new HttpError(404, { error: 'Not found' });
      return ok({ batches: rows(services, input.project_id, 'ORDER BY seq DESC LIMIT ?', input.limit).map(view) });
    },
  }),
  operation({
    tool: { name: 'history_undo', description: '묶음 하나를 되돌린다. 뒤 묶음과 겹치면 지워질 변경 목록을 먼저 돌려주고 confirm이 있어야 되돌린다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/history/undo' }, roles: writers.roles,
    input: z.object({ project_id: id, batch_id: z.string().min(1).optional(), confirm: z.boolean().default(false) }),
    run: (services, principal, input) => {
      const project = writable(services, input.project_id, principal);
      const target = input.batch_id ? rows(services, project.id, 'AND batch_id = ?', input.batch_id)[0] : rows(services, project.id, "AND kind IN ('apply', 'redo') AND undone_by IS NULL AND inverse IS NOT NULL ORDER BY seq DESC LIMIT 1")[0];
      if (!target) throw new HttpError(404, { error: 'Nothing to undo' });
      if (target.inverse === null && target.kind !== 'checkpoint') throw new HttpError(410, { error: 'Inverse of this batch was dropped' });
      if (!undoable(target)) throw new HttpError(409, { error: 'Batch cannot be undone' });
      const touched = new Set(JSON.parse(target.touched) as string[]);
      const overwrites = rows(services, project.id, "AND seq > ? AND kind IN ('apply', 'redo') AND undone_by IS NULL ORDER BY seq", target.seq)
        .map((row) => ({ batch_id: row.batch_id, kind: row.kind, by: row.by, at: row.at, touched: (JSON.parse(row.touched) as string[]).filter((key) => touched.has(key)) }))
        .filter((row) => row.touched.length > 0);
      if (overwrites.length && !input.confirm) return ok({ needs_confirm: true, batch_id: target.batch_id, overwrites });
      return ok(revert(services, project, target, 'undo', actorOf(principal)));
    },
  }),
  operation({
    tool: { name: 'history_redo', description: '가장 최근에 되돌린 묶음을 다시 적용한다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/history/redo' }, roles: writers.roles, input: z.object({ project_id: id }),
    run: (services, principal, input) => {
      const project = writable(services, input.project_id, principal);
      const [latest] = rows(services, project.id, "AND kind = 'undo' AND undone_by IS NULL AND inverse IS NOT NULL AND seq > (SELECT COALESCE(MAX(seq), 0) FROM batches WHERE project_id = ? AND kind = 'apply') ORDER BY seq DESC LIMIT 1", project.id);
      if (!latest) throw new HttpError(409, { error: 'Nothing to redo' });
      return ok(revert(services, project, latest, 'redo', actorOf(principal)));
    },
  }),
  operation({
    tool: { name: 'history_checkpoint', description: '지금 판에 이름 붙은 체크포인트를 남긴다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/history/checkpoint' }, roles: writers.roles, input: z.object({ project_id: id, name: z.string().trim().min(1) }),
    run: ({ db, now }, principal, input) => {
      const project = findProject(db, input.project_id);
      if (!project) throw new HttpError(404, { error: 'Not found' });
      const batchId = newBatchId(); const { version } = loadDoc(db, project);
      recordBatch(db, { project_id: project.id, batch_id: batchId, kind: 'checkpoint', name: input.name, version, ops: '[]', inverse: null, touched: '[]', undo_of: null, by: actorOf(principal), at: new Date(now()).toISOString() });
      return ok({ batch_id: batchId, name: input.name, version }, 201);
    },
  }),
];
