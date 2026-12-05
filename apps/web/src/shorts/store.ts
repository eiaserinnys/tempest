import { api, ApiError } from '../api';
import { batchId, readFailure } from '../doc/batch';
import { Emitter } from '../doc/emitter';
import type { DocView, EditDoc, HistoryBatch, Notice, Op, Overwrite } from '../doc/types';
import { opKeys, recordFix, trackDraft, type AgentDraft } from './draft';
import { applyLocal, revOf } from './local-ops';

export type ShortsApi = Pick<typeof api, 'doc' | 'history' | 'batch' | 'undo' | 'redo' | 'setHold'>;
export type ShortsState = {
  status: 'loading' | 'ready' | 'error'; version: number; doc: EditDoc | null; hold: boolean; notice: Notice | null;
  pendingUndo: { batchId: string; overwrites: Overwrite[] } | null; saving: boolean; mine: string | null; agent: AgentDraft | null;
};

export class ShortsStore extends Emitter<ShortsState> {
  private base: EditDoc | null = null;
  private queue: Op[] = [];
  private inflight: Op[] = [];

  constructor(readonly projectId: string, private readonly me: string, private readonly client: ShortsApi = api, private readonly storage: Storage = localStorage) {
    super({ status: 'loading', version: 0, doc: null, hold: false, notice: null, pendingUndo: null, saving: false, mine: null, agent: null });
  }

  async load() {
    try {
      const [view, history] = await Promise.all([this.client.doc(this.projectId), this.client.history(this.projectId).catch(() => null)]);
      this.take(view, history?.batches ?? null);
    } catch { if (!this.base) this.set({ status: 'error' }); }
  }

  retry = () => { this.set({ status: 'loading' }); void this.load(); };
  dismiss = () => this.set({ notice: null });
  cancelUndo = () => this.set({ pendingUndo: null });

  private take(view: DocView, history: HistoryBatch[] | null) {
    this.base = view.doc;
    const batches = history ?? [];
    this.set({
      status: 'ready', version: view.version, hold: view.hold, doc: this.replay(),
      ...(history ? { mine: batches.find((b) => b.by === this.me && b.undoable)?.batch_id ?? null, agent: trackDraft(this.storage, this.projectId, view.version, view.doc, batches) } : {}),
    });
  }

  private replay() { return applyLocal(this.base!, [...this.inflight, ...this.queue]); }

  edit(ops: Op[]) {
    if (!this.base) return;
    this.queue.push(...ops.map((op) => (op.target_id && op.expected_rev === undefined ? { ...op, expected_rev: revOf(this.base!, op) } : op)));
    this.set({ doc: this.replay(), saving: true });
    void this.flush();
  }

  private async flush() {
    if (this.inflight.length || !this.queue.length) return;
    this.inflight = this.queue.splice(0);
    try {
      const result = await this.client.batch(this.projectId, { base_version: this.current.version, batch_id: batchId(), ops: this.inflight });
      recordFix(this.storage, this.projectId, result.version, opKeys(this.inflight));
      const sent = new Set(this.inflight.map((op) => op.target_id).filter(Boolean));
      await this.loadQuietly();
      for (const [index, op] of this.queue.entries()) if (sent.has(op.target_id)) this.queue[index] = { ...op, expected_rev: revOf(this.base!, op) };
    } catch (error) {
      const failure = readFailure(error);
      this.queue = [];
      this.inflight = [];
      await this.loadQuietly();
      this.set({ notice: failure.notice });
    } finally {
      this.inflight = [];
      if (this.base) this.set({ doc: this.replay(), saving: this.queue.length > 0 });
      void this.flush();
    }
  }

  private async loadQuietly() {
    try {
      const [view, history] = await Promise.all([this.client.doc(this.projectId), this.client.history(this.projectId).catch(() => null)]);
      this.take(view, history?.batches ?? null);
    } catch { this.set({ doc: this.replay() }); }
  }

  async settled() {
    while (this.inflight.length || this.queue.length) await new Promise((resolve) => setTimeout(resolve, 30));
  }

  async undo(target?: string, confirm = false) {
    await this.settled();
    try {
      const result = await this.client.undo(this.projectId, { batch_id: target, confirm });
      if ('needs_confirm' in result) { this.set({ pendingUndo: { batchId: result.batch_id, overwrites: result.overwrites } }); return; }
      this.set({ pendingUndo: null, notice: null });
      await this.load();
    } catch (error) { this.fail(error, '되돌릴 것이 없어요'); }
  }

  async undoMine() { if (this.current.mine) await this.undo(this.current.mine); }

  async redo() {
    await this.settled();
    try { await this.client.redo(this.projectId); await this.load(); } catch (error) { this.fail(error, '다시 할 것이 없어요'); }
  }

  async setHold(hold: boolean) {
    try { await this.client.setHold(this.projectId, hold); this.set({ hold }); } catch (error) { this.fail(error, '보류를 바꾸지 못했어요'); }
  }

  holdChanged(hold: boolean) { this.set({ hold }); }

  async remote(event: { version: number }) {
    if (event.version > this.current.version && !this.inflight.length) await this.load();
  }

  private fail(error: unknown, nothing: string) {
    const failure = readFailure(error);
    const empty = error instanceof ApiError && (error.status === 404 || (error.status === 409 && failure.outcome === 'failed'));
    this.set({ notice: empty ? { kind: 'rejected', text: nothing } : failure.notice });
  }
}
