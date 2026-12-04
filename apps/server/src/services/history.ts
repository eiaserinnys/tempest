import { applyInverse, commit } from '@tempest/edit-doc';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, readers, transaction, writers, type Services } from './context.js';
import { findProject, loadDoc, newBatchId, recordBatch, saveDoc, type BatchRow, type ProjectRow, type StoredInverse } from './doc-store.js';
import { lastJobRowid, notifyNewJobs, sendError } from './docs.js';
import { restoreScenes } from './scene-store.js';
import { actorOf, canSeeProject } from './visibility.js';

const undoable = (row: BatchRow) => (row.kind === 'apply' || row.kind === 'redo') && row.undone_by === null && row.inverse !== null;
function view(row: BatchRow) {
  return { batch_id: row.batch_id, kind: row.kind, name: row.name, version: row.version, by: row.by, at: row.at, op_count: (JSON.parse(row.ops) as unknown[]).length, undoable: undoable(row), undo_of: row.undo_of, undone_by: row.undone_by };
}

export function registerHistory(app: FastifyInstance, services: Services) {
  const { db, events, now } = services;
  const rows = (projectId: string, where: string, ...params: (string | number)[]) => db.prepare(`SELECT * FROM batches WHERE project_id = ? ${where}`).all(projectId, ...params) as BatchRow[];

  function revert(project: ProjectRow, target: BatchRow, kind: 'undo' | 'redo', by: string) {
    const since = lastJobRowid(services);
    const result = transaction(db, () => {
      const current = loadDoc(db, project); const stored = JSON.parse(target.inverse!) as StoredInverse;
      const { doc, inverse, touched } = commit(current.doc, applyInverse(current.doc, stored.doc));
      const scenes = restoreScenes(db, now(), stored.scenes);
      const version = current.version + 1; const batchId = newBatchId(); saveDoc(db, project.id, version, doc);
      recordBatch(db, { project_id: project.id, batch_id: batchId, kind, version, ops: '[]', inverse: JSON.stringify({ doc: inverse, scenes } satisfies StoredInverse), touched: JSON.stringify([...touched, ...Object.keys(scenes).map((id) => `scene:${id}`)]), undo_of: target.batch_id, by, at: new Date(now()).toISOString() });
      db.prepare('UPDATE batches SET undone_by = ? WHERE seq = ?').run(batchId, target.seq);
      return { version, batch_id: batchId, [kind === 'undo' ? 'undone' : 'redone']: target.batch_id };
    });
    events.publish(project.id, { type: 'doc', version: result.version, batch_id: result.batch_id, by }); notifyNewJobs(services, since);
    return result;
  }
  function writable(projectId: string, principal: NonNullable<Parameters<typeof actorOf>[0]>) {
    const project = findProject(db, projectId);
    if (!project) throw new HttpError(404, { error: 'Not found' });
    if (project.hold && 'role' in principal && principal.role === 'agent') throw new HttpError(409, { held: true, error: 'Project is on hold for agent writes' });
    return project;
  }

  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>('/api/projects/:id/history', { config: readers }, async (request, reply) => {
    if (!findProject(db, request.params.id) || !canSeeProject(db, request.principal!, request.params.id)) return reply.code(404).send({ error: 'Not found' });
    const limit = z.coerce.number().int().positive().max(5000).default(500).parse(request.query.limit);
    return { batches: rows(request.params.id, 'ORDER BY seq DESC LIMIT ?', limit).map(view) };
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/history/undo', { config: writers }, async (request, reply) => {
    const body = z.object({ batch_id: z.string().min(1).optional(), confirm: z.boolean().default(false) }).parse(request.body ?? {});
    try {
      const project = writable(request.params.id, request.principal!);
      const target = body.batch_id ? rows(project.id, 'AND batch_id = ?', body.batch_id)[0] : rows(project.id, "AND kind IN ('apply', 'redo') AND undone_by IS NULL AND inverse IS NOT NULL ORDER BY seq DESC LIMIT 1")[0];
      if (!target) return reply.code(404).send({ error: 'Nothing to undo' });
      if (target.inverse === null && target.kind !== 'checkpoint') return reply.code(410).send({ error: 'Inverse of this batch was dropped' });
      if (!undoable(target)) return reply.code(409).send({ error: 'Batch cannot be undone' });
      const touched = new Set(JSON.parse(target.touched) as string[]);
      const overwrites = rows(project.id, "AND seq > ? AND kind IN ('apply', 'redo') AND undone_by IS NULL ORDER BY seq", target.seq)
        .map((row) => ({ batch_id: row.batch_id, kind: row.kind, by: row.by, at: row.at, touched: (JSON.parse(row.touched) as string[]).filter((key) => touched.has(key)) }))
        .filter((row) => row.touched.length > 0);
      if (overwrites.length && !body.confirm) return { needs_confirm: true, batch_id: target.batch_id, overwrites };
      return revert(project, target, 'undo', actorOf(request.principal!));
    } catch (error) { return sendError(reply, error); }
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/history/redo', { config: writers }, async (request, reply) => {
    try {
      const project = writable(request.params.id, request.principal!);
      const [latest] = rows(project.id, "AND kind = 'undo' AND undone_by IS NULL AND inverse IS NOT NULL AND seq > (SELECT COALESCE(MAX(seq), 0) FROM batches WHERE project_id = ? AND kind = 'apply') ORDER BY seq DESC LIMIT 1", project.id);
      if (!latest) return reply.code(409).send({ error: 'Nothing to redo' });
      return revert(project, latest, 'redo', actorOf(request.principal!));
    } catch (error) { return sendError(reply, error); }
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/history/checkpoint', { config: writers }, async (request, reply) => {
    const body = z.object({ name: z.string().trim().min(1) }).parse(request.body);
    const project = findProject(db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Not found' });
    const batchId = newBatchId(); const { version } = loadDoc(db, project);
    recordBatch(db, { project_id: project.id, batch_id: batchId, kind: 'checkpoint', name: body.name, version, ops: '[]', inverse: null, touched: '[]', undo_of: null, by: actorOf(request.principal!), at: new Date(now()).toISOString() });
    return reply.code(201).send({ batch_id: batchId, name: body.name, version });
  });
}
