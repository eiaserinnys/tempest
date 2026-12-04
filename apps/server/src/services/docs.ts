import { randomUUID } from 'node:crypto';
import { batchRequest, isSceneOp, type Op } from '@tempest/contracts';
import { applyOps, checkRevs, OpError } from '@tempest/edit-doc';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import { HttpError, readers, transaction, writers, type Services } from './context.js';
import { docView, findProject, loadDoc, opContext, recordBatch, saveDoc, type BatchRow, type ProjectRow, type StoredInverse } from './doc-store.js';
import { notifyJob } from './jobs-queue.js';
import { applySceneOps, checkSceneRevs } from './scene-store.js';
import { actorOf, canSeeProject } from './visibility.js';

const idPrefix: Record<string, string> = { 'cut.add': 'c', 'cut.add_from_scene': 'c', 'cut.insert_after': 'c', 'slate.add': 'sl', 'text.add': 't', 'audio.add_clip': 'a', 'marker.add': 'mk' };
function withIds(ops: Op[]) {
  return ops.map((op) => (idPrefix[op.op] && !(op.args as { id?: string } | undefined)?.id ? { ...op, args: { ...op.args, id: `${idPrefix[op.op]}_${randomUUID().slice(0, 8)}` } } : op));
}
export function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof HttpError) return reply.code(error.status).send(error.body);
  if (error instanceof OpError) return reply.code(400).send({ error: error.message, op_index: error.opIndex ?? null });
  throw error;
}
const jobIdsSince = (services: Services, rowid: number) => (services.db.prepare('SELECT id FROM jobs WHERE rowid > ?').all(rowid) as { id: string }[]).map((row) => row.id);
export const lastJobRowid = (services: Services) => (services.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM jobs').get() as { n: number }).n;
export function notifyNewJobs(services: Services, since: number) { for (const id of jobIdsSince(services, since)) notifyJob(services, id); }

export function applyBatch(services: Services, project: ProjectRow, principal: Principal, batchId: string, rawOps: Op[]) {
  const { db, events, now } = services; const by = actorOf(principal);
  if (project.hold && 'role' in principal && principal.role === 'agent') throw new HttpError(409, { held: true, error: 'Project is on hold for agent writes' });
  const done = db.prepare('SELECT version FROM batches WHERE project_id = ? AND batch_id = ?').get(project.id, batchId) as Pick<BatchRow, 'version'> | undefined;
  if (done) return { version: done.version, batch_id: batchId, applied: [], duplicate: true };
  const ops = withIds(rawOps); const since = lastJobRowid(services);
  const result = transaction(db, () => {
    const current = loadDoc(db, project);
    const conflict = [...checkRevs(current.doc, ops), ...checkSceneRevs(db, ops)].sort((a, b) => a.op_index - b.op_index);
    if (conflict.length) throw new HttpError(409, { conflict });
    const indexed = ops.map((op, index) => ({ op, index }));
    const scenes = applySceneOps(db, now(), indexed.filter(({ op }) => isSceneOp(op.op)), by);
    const docOps = indexed.filter(({ op }) => !isSceneOp(op.op));
    let applied;
    try { applied = applyOps(current.doc, docOps.map(({ op }) => op), opContext(db)); }
    catch (error) { if (error instanceof OpError && error.opIndex !== undefined) throw new OpError(error.message, docOps[error.opIndex].index); throw error; }
    const version = current.version + 1; saveDoc(db, project.id, version, applied.doc);
    const inverse: StoredInverse = { doc: applied.inverse, scenes: scenes.inverse };
    recordBatch(db, { project_id: project.id, batch_id: batchId, kind: 'apply', version, ops: JSON.stringify(ops), inverse: JSON.stringify(inverse), touched: JSON.stringify([...applied.touched, ...scenes.touched]), undo_of: null, by, at: new Date(now()).toISOString() });
    return { version, batch_id: batchId, applied: applied.applied.map((item) => ({ ...item, op_index: docOps[item.op_index].index })) };
  });
  events.publish(project.id, { type: 'doc', version: result.version, batch_id: result.batch_id, by }); notifyNewJobs(services, since);
  return result;
}

export function registerDocs(app: FastifyInstance, services: Services) {
  const { db, events } = services;
  app.get<{ Params: { id: string } }>('/api/projects/:id/doc', { config: readers }, async (request, reply) => {
    const project = findProject(db, request.params.id);
    if (!project || !canSeeProject(db, request.principal!, project.id)) return reply.code(404).send({ error: 'Not found' });
    const { version, doc } = loadDoc(db, project); return docView(project, version, doc);
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/batch', { config: writers }, async (request, reply) => {
    const body = batchRequest.parse(request.body); const project = findProject(db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Not found' });
    try { return applyBatch(services, project, request.principal!, body.batch_id, body.ops); } catch (error) { return sendError(reply, error); }
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/hold', { config: writers }, async (request, reply) => {
    const body = z.object({ hold: z.boolean() }).parse(request.body); const principal = request.principal!;
    if (!body.hold && 'role' in principal && principal.role !== 'director') return reply.code(403).send({ error: 'Only the director can release a hold' });
    if (!db.prepare('UPDATE projects SET hold = ? WHERE id = ?').run(body.hold ? 1 : 0, request.params.id).changes) return reply.code(404).send({ error: 'Not found' });
    events.publish(request.params.id, { type: 'hold', hold: body.hold }); return { hold: body.hold };
  });
}
