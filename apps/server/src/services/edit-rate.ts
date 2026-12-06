import type { EditDoc } from '@tempest/contracts';
import { convertRate, sameRate, type Fps } from '@tempest/edit-doc';
import { z } from 'zod';
import type { Database } from '../db.js';
import { HttpError, transaction } from './context.js';
import { findProject, loadDoc, newBatchId, recordBatch, saveDoc } from './doc-store.js';
import { ok, operation } from './operation.js';
import { actorOf } from './visibility.js';

const RATES: Record<string, Fps> = { '50': { num: 50, den: 1 }, '59.94': { num: 60000, den: 1001 }, '60': { num: 60, den: 1 } };
const rateLabel = (fps: Fps) => String(Math.round((fps.num / fps.den) * 100) / 100);

export function convertStored(db: Database, projectId: string, version: number, doc: EditDoc, to: Fps, by: string, at: string) {
  const next = version + 1;
  saveDoc(db, projectId, next, convertRate(doc, to));
  db.prepare('UPDATE edit_docs SET unit_version = ? WHERE project_id = ?').run(next, projectId);
  db.prepare('UPDATE batches SET inverse = NULL WHERE project_id = ?').run(projectId);
  const batchId = newBatchId();
  recordBatch(db, { project_id: projectId, batch_id: batchId, kind: 'checkpoint', name: `편집 단위 ${rateLabel(to)}`, version: next, ops: '[]', inverse: null, touched: '[]', undo_of: null, by, at });
  return { version: next, batch_id: batchId };
}

export const editRateOperations = [
  operation({
    route: { method: 'POST', url: '/api/projects/:project_id/edit_rate' }, roles: ['director'],
    input: z.object({ project_id: z.string().min(1), fps: z.union([z.literal(50), z.literal(59.94), z.literal(60)]), base_version: z.number().int().min(0) }),
    run: ({ db, events, now }, principal, input) => {
      const project = findProject(db, input.project_id);
      if (!project) throw new HttpError(404, { error: 'Not found' });
      const to = RATES[String(input.fps)]; const by = actorOf(principal);
      const result = transaction(db, () => {
        const current = loadDoc(db, project);
        if (input.base_version < current.unitVersion) throw new HttpError(409, { conflict: [], reload: true, version: current.version, unit_version: current.unitVersion });
        if (sameRate(current.doc.sequence.fps, to)) return { version: current.version, unit_version: current.unitVersion, changed: false as const };
        const done = convertStored(db, project.id, current.version, current.doc, to, by, new Date(now()).toISOString());
        return { version: done.version, unit_version: done.version, changed: true as const, batch_id: done.batch_id };
      });
      if (result.changed) events.publish(project.id, { type: 'doc', version: result.version, batch_id: result.batch_id, by });
      return ok({ version: result.version, unit_version: result.unit_version, changed: result.changed });
    },
  }),
];
