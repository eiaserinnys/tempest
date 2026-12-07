import type { OpContext } from '@tempest/edit-doc';
import { api } from '../api';
import { EditorStore, type EditorApi, type EditorState, type EditOptions } from '../doc/editor-store';
import type { DocView, HistoryBatch, Op, Outcome } from '../doc/types';
import { opKeys, recordFix, trackDraft, type AgentDraft } from './draft';
import { revOf } from './local-ops';

export type ShortsApi = EditorApi;
export type ShortsState = EditorState & { agent: AgentDraft | null };

function recordingFixes(client: ShortsApi, storage: Storage): ShortsApi {
  return {
    ...client,
    batch: async (projectId, body) => {
      const result = await client.batch(projectId, body);
      recordFix(storage, projectId, result.version, opKeys(body.ops));
      return result;
    },
  };
}

export class ShortsStore extends EditorStore {
  declare protected current: ShortsState;

  constructor(projectId: string, me: string, client: ShortsApi = api, private readonly storage: Storage = localStorage, context?: OpContext) {
    super(projectId, me, recordingFixes(client, storage), context);
    this.current = { ...this.current, agent: null };
  }

  override get state(): ShortsState { return this.current; }

  edit(ops: Op[], options?: EditOptions): Promise<Outcome> {
    return this.apply((base) => ops.map((op) => (op.target_id && op.expected_rev === undefined ? { ...op, expected_rev: revOf(base, op) } : op)), options);
  }

  protected override derive(view: DocView, history: HistoryBatch[] | null) {
    return history ? { agent: trackDraft(this.storage, this.projectId, view.version, view.doc, history) } : {};
  }

  protected override announce() {}
}
