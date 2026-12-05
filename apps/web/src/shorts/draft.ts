import type { EditDoc, HistoryBatch, Op } from '../doc/types';
import { cuesOf } from './local-ops';

type Saved = { seen?: { version: number; keys: string[] }; draft?: { batch: string; keys: string[] }; fixes?: { version: number; keys: string[] }[] };
export type AgentDraft = { batch: HistoryBatch; added: Set<string>; fixed: Set<string>; fixCount: number; lastFix: number | null };

const storageKey = (projectId: string) => `tempest:shorts:${projectId}`;
const PREFIX: Record<string, string> = { cut: 'cut', text: 'text', audio: 'clip' };

function read(storage: Storage, projectId: string): Saved {
  try { return JSON.parse(storage.getItem(storageKey(projectId)) ?? '{}') as Saved; } catch { return {}; }
}
function write(storage: Storage, projectId: string, saved: Saved) {
  try { storage.setItem(storageKey(projectId), JSON.stringify(saved)); } catch { return; }
}

export function keysOf(doc: EditDoc) {
  return [...doc.cuts.map((cut) => `cut:${cut.id}`), ...Object.values(cuesOf(doc)).flat().map((cue) => `text:${cue.id}`), ...doc.audio.clips.map((clip) => `clip:${clip.id}`)];
}

export function opKeys(ops: Op[]) {
  return [...new Set(ops.flatMap((op) => {
    const prefix = PREFIX[op.op.split('.')[0]]; const id = op.target_id ?? (op.args as { id?: string } | undefined)?.id;
    return prefix && id ? [`${prefix}:${id}`] : [];
  }))];
}

export function latestAgentBatch(history: HistoryBatch[]) {
  const batch = history.find((b) => b.kind === 'apply' && b.by.startsWith('agent:'));
  return batch && !batch.undone_by ? batch : null;
}

export function trackDraft(storage: Storage, projectId: string, version: number, doc: EditDoc, history: HistoryBatch[]): AgentDraft | null {
  const saved = read(storage, projectId);
  const batch = latestAgentBatch(history);
  const now = keysOf(doc);
  if (batch && saved.draft?.batch !== batch.batch_id) {
    const before = new Set(saved.seen && saved.seen.version < batch.version ? saved.seen.keys : []);
    saved.draft = { batch: batch.batch_id, keys: now.filter((key) => !before.has(key)) };
  }
  saved.seen = { version, keys: now };
  write(storage, projectId, saved);
  if (!batch) return null;
  const later = history.filter((b) => b.kind === 'apply' && !b.undone_by && b.version > batch.version && !b.by.startsWith('agent:'));
  const present = new Set(now);
  return {
    batch, added: new Set(saved.draft!.keys.filter((key) => present.has(key))),
    fixed: new Set((saved.fixes ?? []).filter((fix) => fix.version > batch.version).flatMap((fix) => fix.keys)),
    fixCount: later.length, lastFix: later[0]?.version ?? null,
  };
}

export function recordFix(storage: Storage, projectId: string, version: number, keys: string[]) {
  if (!keys.length) return;
  const saved = read(storage, projectId);
  saved.fixes = [...(saved.fixes ?? []), { version, keys }].slice(-200);
  write(storage, projectId, saved);
}
