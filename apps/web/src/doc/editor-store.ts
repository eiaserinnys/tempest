import { api, ApiError } from '../api';
import { personName } from '../people';
import { batchId, readFailure, SLIP_LIMIT } from './batch';
import { describeChanges } from './changes';
import { Emitter } from './emitter';
import type { DocView, Edit, EditDoc, HistoryBatch, Notice, Outcome, Overwrite } from './types';

export type EditorApi = Pick<typeof api, 'doc' | 'history' | 'batch' | 'undo' | 'redo' | 'setHold'>;
export type PendingUndo = { batchId: string; overwrites: Overwrite[] };
export type EditorState = {
  status: 'loading' | 'ready' | 'error'; version: number; doc: EditDoc | null; hold: boolean;
  notice: Notice | null; pendingUndo: PendingUndo | null; saving: boolean; mine: string | null;
};

const OWN_BATCH_LIMIT = 50;

export class EditorStore extends Emitter<EditorState> {
  private tail: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private readonly ownBatches = new Set<string>();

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
    if (view.version < this.current.version) return;
    const mine = history.find((batch) => batch.by === this.me && batch.undoable)?.batch_id ?? null;
    this.set({ status: 'ready', version: view.version, doc: view.doc, hold: view.hold, mine });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    this.queued += 1;
    this.set({ saving: true });
    const run = this.tail.then(task).finally(() => {
      this.queued -= 1;
      if (!this.queued) this.set({ saving: false });
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  private remember(id: string) {
    this.ownBatches.add(id);
    if (this.ownBatches.size > OWN_BATCH_LIMIT) this.ownBatches.delete(this.ownBatches.values().next().value!);
  }

  apply(edit: Edit): Promise<Outcome> {
    return this.enqueue(async () => {
      const ops = typeof edit === 'function' ? edit(this.current.doc!) : edit;
      if (!ops?.length) return 'ok';
      const id = batchId();
      this.remember(id);
      try {
        await this.client.batch(this.projectId, { base_version: this.current.version, batch_id: id, ops });
        await this.load();
        return 'ok';
      } catch (error) {
        this.ownBatches.delete(id);
        const failure = readFailure(error, ops);
        if (failure.outcome === 'conflict') await this.load();
        this.set({ notice: failure.notice });
        return failure.outcome;
      }
    });
  }

  undo(target?: string, confirm = false): Promise<Outcome | 'confirm'> {
    return this.enqueue(() => this.sendUndo(target, confirm));
  }

  async undoMine() {
    await this.enqueue(async () => { if (this.current.mine) await this.sendUndo(this.current.mine, false); });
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
    return this.enqueue(async () => {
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
