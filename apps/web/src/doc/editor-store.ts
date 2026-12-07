import { api, ApiError } from '../api';
import { personName } from '../people';
import { batchId, readFailure } from './batch';
import { describeChanges } from './changes';
import { Emitter } from './emitter';
import type { DocView, EditDoc, HistoryBatch, Notice, Op, Outcome, Overwrite } from './types';

export type EditorApi = Pick<typeof api, 'doc' | 'history' | 'batch' | 'undo' | 'redo' | 'setHold'>;
export type PendingUndo = { batchId: string; overwrites: Overwrite[] };
export type EditorState = {
  status: 'loading' | 'ready' | 'error'; version: number; doc: EditDoc | null; hold: boolean;
  notice: Notice | null; pendingUndo: PendingUndo | null; saving: boolean; mine: string | null;
};

export class EditorStore extends Emitter<EditorState> {
  constructor(readonly projectId: string, private readonly me: string, private readonly client: EditorApi = api) {
    super({ status: 'loading', version: 0, doc: null, hold: false, notice: null, pendingUndo: null, saving: false, mine: null });
  }

  async load() {
    try {
      const [view, history] = await Promise.all([this.client.doc(this.projectId), this.client.history(this.projectId).catch(() => null)]);
      this.take(view, history?.batches ?? []);
    } catch { if (!this.current.doc) this.set({ status: 'error' }); }
  }

  retry = () => { this.set({ status: 'loading' }); void this.load(); };

  private take(view: DocView, history: HistoryBatch[]) {
    const mine = history.find((batch) => batch.by === this.me && batch.undoable)?.batch_id ?? null;
    this.set({ status: 'ready', version: view.version, doc: view.doc, hold: view.hold, mine });
  }

  async apply(ops: Op[]): Promise<Outcome> {
    this.set({ saving: true });
    try {
      await this.client.batch(this.projectId, { base_version: this.current.version, batch_id: batchId(), ops });
      await this.load();
      return 'ok';
    } catch (error) {
      const failure = readFailure(error, ops);
      if (failure.outcome === 'conflict') await this.load();
      this.set({ notice: failure.notice });
      return failure.outcome;
    } finally { this.set({ saving: false }); }
  }

  async undo(target?: string, confirm = false): Promise<Outcome | 'confirm'> {
    try {
      const result = await this.client.undo(this.projectId, { batch_id: target, confirm });
      if ('needs_confirm' in result) { this.set({ pendingUndo: { batchId: result.batch_id, overwrites: result.overwrites } }); return 'confirm'; }
      this.set({ pendingUndo: null, notice: null });
      await this.load();
      return 'ok';
    } catch (error) { return this.fail(error, '되돌릴 것이 없어요'); }
  }

  async undoMine() {
    if (this.current.mine) await this.undo(this.current.mine);
  }

  async redo(): Promise<Outcome> {
    try { await this.client.redo(this.projectId); await this.load(); return 'ok'; } catch (error) { return this.fail(error, '다시 할 것이 없어요'); }
  }

  async setHold(hold: boolean) {
    try { await this.client.setHold(this.projectId, hold); this.set({ hold }); } catch (error) { this.fail(error, '보류를 바꾸지 못했어요'); }
  }

  cancelUndo = () => this.set({ pendingUndo: null });
  dismiss = () => this.set({ notice: null });

  async remote(event: { version: number; batch_id: string; by: string }) {
    if (event.version <= this.current.version) return;
    const before = this.current.doc;
    await this.load();
    if (event.by === this.me) return;
    const parts = before && this.current.doc ? describeChanges(before, this.current.doc) : [];
    const what = parts.length ? `${parts.join(', ')}를 바꿨어요` : '고쳤어요';
    this.set({ notice: { kind: 'agent', text: `${personName(event.by)} 님이 ${what} · 판 ${event.version}`, batchId: event.batch_id, version: event.version } });
  }

  holdChanged(hold: boolean) { this.set({ hold }); }

  private fail(error: unknown, nothing: string): Outcome {
    const failure = readFailure(error);
    const empty = error instanceof ApiError && (error.status === 404 || (error.status === 409 && failure.outcome === 'failed'));
    this.set({ notice: empty ? { kind: 'rejected', text: nothing } : failure.notice });
    return failure.outcome;
  }
}
