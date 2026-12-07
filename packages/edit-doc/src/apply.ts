import { docOpArgs, isSceneOp, type Conflict, type DocOpName, type EditDoc, type Op } from '@tempest/contracts';
import { commit } from './commit.js';
import { OpError, type Handler, type OpContext } from './context.js';
import { cellHandlers } from './ops-cell.js';
import { cutHandlers } from './ops-cut.js';
import { miscHandlers } from './ops-misc.js';
import { trackHandlers } from './ops-track.js';

const handlers = { ...cutHandlers, ...cellHandlers, ...miscHandlers, ...trackHandlers } as Record<DocOpName, Handler<unknown>>;
export type Applied = { op_index: number; op: string; target_id: string | null; changed_length?: string[] };

export function applyOps(doc: EditDoc, ops: Op[], ctx: OpContext) {
  const draft = structuredClone(doc); const applied: Applied[] = [];
  ops.forEach((op, index) => {
    if (isSceneOp(op.op)) throw new OpError(`${op.op} is not a document op`, index);
    const parsed = docOpArgs[op.op].safeParse(op.args ?? {});
    if (!parsed.success) throw new OpError(`${op.op}: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join(', ')}`, index);
    try {
      const result = handlers[op.op](draft, parsed.data, op.target_id, ctx);
      applied.push({ op_index: index, op: op.op, target_id: op.target_id ?? result?.id ?? null, ...(result?.changed_length ? { changed_length: result.changed_length } : {}) });
    } catch (error) {
      if (error instanceof OpError) throw new OpError(`${op.op}: ${error.message}`, index);
      throw error;
    }
  });
  const { inverse, touched } = commit(doc, draft);
  return { doc: draft, inverse, touched, applied };
}

function entity(doc: EditDoc, op: Op): { rev?: number } | undefined {
  const family = op.op.split('.')[0]; const id = op.target_id;
  if (family === 'cut') return doc.cuts.find((cut) => cut.id === id);
  if (family === 'cell') return doc.cells.find((cell) => cell.id === id);
  if (family === 'slate') return doc.slates.find((slate) => slate.id === id);
  if (family === 'text') return Object.values(doc.texts).flat().find((cue) => cue.id === id);
  if (family === 'marker') return doc.markers.list.find((marker) => marker.id === id);
  if (family === 'audio') return doc.audio.clips.find((clip) => clip.id === id);
  if (family === 'output') return doc.outputs.find((output) => output.name === id);
  return undefined;
}

const creatingOps = new Set(['cut.add', 'cut.add_from_scene', 'cut.insert_after', 'cell.add', 'slate.add', 'text.add', 'marker.add', 'audio.add_clip', 'output.upsert']);
const entityKey = (op: Op, id: unknown) => `${op.op.split('.')[0]}:${String(id)}`;
function createdKey(op: Op) {
  const args = (op.args ?? {}) as { id?: unknown; name?: unknown };
  return creatingOps.has(op.op) ? entityKey(op, op.op === 'output.upsert' ? args.name : args.id) : undefined;
}

export function checkRevs(doc: EditDoc, ops: Op[]): Conflict[] {
  const created = new Set<string>();
  return ops.flatMap((op, op_index) => {
    const conflict = revConflict(doc, op, op_index, created);
    const key = createdKey(op); if (key) created.add(key);
    return conflict;
  });
}

function revConflict(doc: EditDoc, op: Op, op_index: number, created: Set<string>): Conflict[] {
  if (op.target_id === undefined || isSceneOp(op.op)) return [];
  const current = entity(doc, op); const current_rev = current?.rev ?? null;
  if (!current && created.has(entityKey(op, op.target_id))) return [];
  if (current && (op.expected_rev === undefined || op.expected_rev === current_rev)) return [];
  return [{ op_index, target_id: op.target_id, expected_rev: op.expected_rev ?? null, current_rev, current: current ?? null }];
}
