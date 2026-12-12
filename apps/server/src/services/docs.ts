import { randomUUID } from 'node:crypto';
import { batchRequest, isSceneOp, type Op } from '@tempest/contracts';
import { applyOps, checkDoc, checkRevs, OpError } from '@tempest/edit-doc';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import { HttpError, readers, transaction, writers, type Services } from './context.js';
import { docView, findProject, loadDoc, opContext, recordBatch, saveDoc, type BatchRow, type ProjectRow, type StoredInverse } from './doc-store.js';
import { projectFontChecker } from './fonts.js';
import { notifyJob } from './jobs-queue.js';
import { ok, operation } from './operation.js';
import { addToLibrary, usedMediaIds } from './project-media.js';
import { applySceneOps, checkSceneRevs } from './scene-store.js';
import { actorOf, canSeeProject } from './visibility.js';

const short = (prefix: string) => () => `${prefix}_${randomUUID().slice(0, 8)}`;
const newId: Record<string, () => string> = { 'cut.add': short('c'), 'cut.add_from_scene': short('c'), 'cut.insert_after': short('c'), 'cell.add': short('cl'), 'slate.add': short('sl'), 'text.add': short('t'), 'audio.add_clip': short('a'), 'marker.add': short('mk'), 'scene.create': () => `s_${randomUUID()}` };
function withIds(ops: Op[]) {
  return ops.map((op) => (newId[op.op] && !(op.args as { id?: string } | undefined)?.id ? { ...op, args: { ...op.args, id: newId[op.op]() } } : op));
}
const jobIdsSince = (services: Services, rowid: number) => (services.db.prepare('SELECT id FROM jobs WHERE rowid > ?').all(rowid) as { id: string }[]).map((row) => row.id);
export const lastJobRowid = (services: Services) => (services.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM jobs').get() as { n: number }).n;
export function notifyNewJobs(services: Services, since: number) { for (const id of jobIdsSince(services, since)) notifyJob(services, id); }

export function applyBatch(services: Services, project: ProjectRow, principal: Principal, batchId: string, rawOps: Op[], baseVersion?: number) {
  const { db, events, now } = services; const by = actorOf(principal);
  if (project.hold && 'role' in principal && principal.role === 'agent') throw new HttpError(409, { held: true, error: 'Project is on hold for agent writes' });
  const done = db.prepare('SELECT version FROM batches WHERE project_id = ? AND batch_id = ?').get(project.id, batchId) as Pick<BatchRow, 'version'> | undefined;
  if (done) return { version: done.version, batch_id: batchId, applied: [], duplicate: true };
  const ops = withIds(rawOps); const since = lastJobRowid(services);
  const result = transaction(db, () => {
    const current = loadDoc(db, project);
    if (baseVersion !== undefined && baseVersion < current.unitVersion) throw new HttpError(409, { conflict: [], reload: true, version: current.version, unit_version: current.unitVersion });
    const conflict = [...checkRevs(current.doc, ops), ...checkSceneRevs(db, ops)].sort((a, b) => a.op_index - b.op_index);
    if (conflict.length) throw new HttpError(409, { conflict });
    const indexed = ops.map((op, index) => ({ op, index }));
    const scenes = applySceneOps(db, now(), indexed.filter(({ op }) => isSceneOp(op.op)), by);
    const docOps = indexed.filter(({ op }) => !isSceneOp(op.op));
    let applied;
    try { applied = applyOps(current.doc, docOps.map(({ op }) => op), opContext(db)); }
    catch (error) { if (error instanceof OpError && error.opIndex !== undefined) throw new OpError(error.message, docOps[error.opIndex].index); throw error; }
    const version = current.version + 1; saveDoc(db, project.id, version, applied.doc);
    addToLibrary(db, project.id, usedMediaIds(applied.doc), by, now());
    const inverse: StoredInverse = { doc: applied.inverse, scenes: scenes.inverse };
    recordBatch(db, { project_id: project.id, batch_id: batchId, kind: 'apply', version, ops: JSON.stringify(ops), inverse: JSON.stringify(inverse), touched: JSON.stringify([...applied.touched, ...scenes.touched]), undo_of: null, by, at: new Date(now()).toISOString() });
    return { version, batch_id: batchId, applied: applied.applied.map((item) => ({ ...item, op_index: docOps[item.op_index].index })) };
  });
  events.publish(project.id, { type: 'doc', version: result.version, batch_id: result.batch_id, by }); notifyNewJobs(services, since);
  return result;
}

const id = z.string().min(1);
const notFound = () => new HttpError(404, { error: 'Not found' });
function readDoc({ db }: Services, principal: Principal, projectId: string) {
  const project = findProject(db, projectId);
  if (!project || !canSeeProject(db, principal, project.id)) throw notFound();
  return { project, ...loadDoc(db, project) };
}

export const docOperations = [
  operation({
    tool: { name: 'doc_get', description: '프로젝트의 편집 문서와 판 번호, 보류 상태를 돌려준다.' },
    route: { method: 'GET', url: '/api/projects/:project_id/doc' }, roles: readers.roles, input: z.object({ project_id: id }),
    run: (services, principal, input) => {
      const { project, version, doc } = readDoc(services, principal, input.project_id); return ok(docView(project, version, doc));
    },
  }),
  operation({
    tool: { name: 'doc_check', description: '저장된 편집 문서에서 다시 볼 곳(검은 구간, 읽기 짧은 자막, 작은 글자, 가장자리 글자, 긴 무음, 겹친 자막, 없는 글꼴)을 경고 목록으로 돌려준다. 경고는 저장과 렌더를 막지 않는다.' },
    roles: readers.roles, input: z.object({ project_id: id }),
    run: async (services, principal, input) => {
      const { project, version, doc } = readDoc(services, principal, input.project_id);
      const hasFont = await projectFontChecker(services.db, project.id);
      return ok({ version, warnings: checkDoc(doc, { hasFont }) });
    },
  }),
  operation({
    tool: { name: 'batch_apply', description: '편집 op 묶음을 한 번에 적용한다. expected_rev가 어긋나면 conflict, 보류 중이면 held로 전체를 거절한다. 프레임 인자는 편집 프레임(문서 sequence.fps)이다. base_version에는 doc_get으로 읽은 version을 넣는다. 409에 reload가 있으면 doc_get으로 다시 읽고 보낸다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/batch' }, roles: writers.roles, input: batchRequest.extend({ project_id: id }),
    run: (services, principal, input) => {
      const project = findProject(services.db, input.project_id);
      if (!project) throw notFound();
      return ok(applyBatch(services, project, principal, input.batch_id, input.ops, input.base_version));
    },
  }),
  operation({
    tool: { name: 'project_set_hold', description: '프로젝트의 에이전트 쓰기 보류를 켜거나 끈다. 끄기는 디렉터만 한다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/hold' }, roles: writers.roles, input: z.object({ project_id: id, hold: z.boolean() }),
    run: ({ db, events }, principal, input) => {
      if (!input.hold && 'role' in principal && principal.role !== 'director') throw new HttpError(403, { error: 'Only the director can release a hold' });
      if (!db.prepare('UPDATE projects SET hold = ? WHERE id = ?').run(input.hold ? 1 : 0, input.project_id).changes) throw notFound();
      events.publish(input.project_id, { type: 'hold', hold: input.hold }); return ok({ hold: input.hold });
    },
  }),
];
