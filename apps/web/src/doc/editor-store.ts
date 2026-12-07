import type { OpContext } from '@tempest/edit-doc';
import { api, ApiError } from '../api';
import { personName } from '../people';
import { readFailure, SLIP_LIMIT } from './batch';
import { describeChanges } from './changes';
import { Emitter } from './emitter';
import { applyToDoc, PendingEdits, type ChangeOptions } from './pending';
import type { DocView, Edit, EditDoc, HistoryBatch, Notice, Outcome, Overwrite } from './types';

export type EditorApi = Pick<typeof api, 'doc' | 'history' | 'batch' | 'undo' | 'redo' | 'setHold'>;
export type PendingUndo = { batchId: string; overwrites: Overwrite[] };
export type EditOptions = ChangeOptions<EditDoc>;
export type EditorState = {
  status: 'loading' | 'ready' | 'error'; version: number; confirmed: EditDoc | null; doc: EditDoc | null; hold: boolean;
  notice: Notice | null; pendingUndo: PendingUndo | null; saving: boolean; mine: string | null;
};

const OWN_BATCH_LIMIT = 50;
const NO_CONTEXT: OpContext = { media: () => undefined, scene: () => undefined, music: () => undefined };

export class EditorStore extends Emitter<EditorState> {
  private readonly ownBatches = new Set<string>();
  private readonly pending = new PendingEdits<EditDoc>({
    confirmed: () => ({ version: this.current.version, doc: this.current.confirmed! }),
    reduce: (doc, ops) => applyToDoc(doc, ops, this.context),
    send: async (id, ops) => {
      this.remember(id);
      try { return await this.client.batch(this.projectId, { base_version: this.current.version, batch_id: id, ops }); }
      catch (error) { this.ownBatches.delete(id); throw error; }
    },
    reload: () => this.load(),
    failed: (error, ops) => {
      const failure = readFailure(error, ops);
      this.set({ notice: failure.notice });
      return failure.outcome;
    },
    changed: (listChanged) => this.set({ ...(listChanged && this.current.confirmed ? { doc: this.pending.view() } : {}), saving: this.pending.busy }),
  });

  constructor(readonly projectId: string, private readonly me: string, private readonly client: EditorApi = api, private context: OpContext = NO_CONTEXT) {
    super({ status: 'loading', version: 0, confirmed: null, doc: null, hold: false, notice: null, pendingUndo: null, saving: false, mine: null });
  }

  setContext(context: OpContext) {
    this.context = context;
    if (this.pending.size) this.set({ doc: this.pending.view() });
  }

  async load() {
    try {
      const [view, history] = await Promise.all([this.client.doc(this.projectId), this.client.history(this.projectId).catch(() => null)]);
      this.take(view, history?.batches ?? null);
    } catch { if (!this.current.doc) this.set({ status: 'error' }); }
  }

  retry = () => { this.set({ status: 'loading' }); void this.load(); };

  private take(view: DocView, history: HistoryBatch[] | null) {
    if (view.version < this.current.version) return;
    const batches = history ?? [];
    const mine = batches.find((batch) => batch.by === this.me && batch.undoable)?.batch_id ?? null;
    this.pending.confirm(view.version, new Set(batches.map((batch) => batch.batch_id)));
    this.set({ status: 'ready', version: view.version, confirmed: view.doc, doc: this.pending.view(view.doc), hold: view.hold, mine, ...this.derive(view, history) });
  }

  protected derive(_view: DocView, _history: HistoryBatch[] | null): object { return {}; }

  private remember(id: string) {
    this.ownBatches.add(id);
    if (this.ownBatches.size > OWN_BATCH_LIMIT) this.ownBatches.delete(this.ownBatches.values().next().value!);
  }

  apply(edit: Edit, options?: EditOptions): Promise<Outcome> {
    return this.pending.apply(edit, options);
  }

  release = () => this.pending.release();

  barrier(task: (version: number) => Promise<unknown>): Promise<void> {
    return this.pending.barrier(async () => { await task(this.current.version); await this.load(); });
  }

  undo(target?: string, confirm = false): Promise<Outcome | 'confirm'> {
    return this.pending.barrier(() => this.sendUndo(target, confirm));
  }

  async undoMine() {
    await this.pending.barrier(async () => { if (this.current.mine) await this.sendUndo(this.current.mine, false); });
  }

  private async sendUndo(target: string | undefined, confirm: boolean): Promise<Outcome | 'confirm'> {
    try {
      const result = await this.client.undo(this.projectId, { batch_id: target, confirm });
      if ('needs_confirm' in result) { this.set({ pendingUndo: { batchId: result.batch_id, overwrites: result.overwrites } }); return 'confirm'; }
      this.remember(result.batch_id);
      this.set({ pendingUndo: null, notice: null });
      await this.load();
      return 'ok';
    } catch (error) { return this.fail(error, '되돌릴 것이 없어요'); }
  }

  redo(): Promise<Outcome> {
    return this.pending.barrier(async () => {
      try {
        this.remember((await this.client.redo(this.projectId)).batch_id);
        await this.load();
        return 'ok';
      } catch (error) { return this.fail(error, '다시 할 것이 없어요'); }
    });
  }

  async setHold(hold: boolean) {
    try { await this.client.setHold(this.projectId, hold); this.set({ hold }); } catch (error) { this.fail(error, '보류를 바꾸지 못했어요'); }
  }

  cancelUndo = () => this.set({ pendingUndo: null });
  dismiss = () => this.set({ notice: null });
  slipLimited = () => this.set({ notice: SLIP_LIMIT });

  async remote(event: { version: number; batch_id: string; by: string }) {
    if (event.version <= this.current.version || this.ownBatches.has(event.batch_id)) return;
    const before = this.current.confirmed;
    await this.load();
    if (event.by !== this.me) this.announce(before, event);
  }

  protected announce(before: EditDoc | null, event: { version: number; batch_id: string; by: string }) {
    const parts = before && this.current.confirmed ? describeChanges(before, this.current.confirmed) : [];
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
