import { api, ApiError } from '../api';
import { batchId, readFailure } from './batch';
import { Emitter } from './emitter';
import { rat, sec } from './time';
import type { HistoryBatch, Notice, Op, Outcome, Rational, Scene } from './types';

export type SceneApi = {
  scenes: (mediaId: string) => Promise<Scene[]>; doc: (projectId: string) => Promise<{ version: number }>;
  batch: typeof api.batch; history: typeof api.history; undo: typeof api.undo; redo: typeof api.redo;
};
export const sceneApi: SceneApi = { scenes: api.mediaScenes, doc: api.doc, batch: api.batch, history: api.history, undo: api.undo, redo: api.redo };
export type SceneState = { status: 'loading' | 'ready' | 'error'; scenes: Scene[]; notice: Notice | null; saving: boolean; canUndo: boolean; canRedo: boolean };

const UNDO_OVERLAP: Notice = { kind: 'conflict', text: '다른 곳에서 먼저 고쳐서 되돌리지 않았어요' };
const REDO_OVERLAP: Notice = { kind: 'conflict', text: '다른 곳에서 먼저 고쳐서 다시 실행하지 않았어요' };
const GONE = [404, 409, 410];

const cutsInside = (scene: Scene, at: Rational) => sec(scene.in_t) + 1e-6 < sec(at) && sec(at) < sec(scene.out_t) - 1e-6;

function nextRedo(batches: HistoryBatch[]) {
  for (const batch of batches) {
    if (batch.kind === 'apply') return null;
    if (batch.kind === 'undo' && !batch.undone_by) return batch.batch_id;
  }
  return null;
}

export class SceneStore extends Emitter<SceneState> {
  private past: string[] = [];
  private future: string[] = [];
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(readonly mediaId: string, readonly projectId: string, private readonly client: SceneApi = sceneApi) {
    super({ status: 'loading', scenes: [], notice: null, saving: false, canUndo: false, canRedo: false });
  }

  async load() {
    try { this.set({ status: 'ready', scenes: await this.client.scenes(this.mediaId) }); } catch { if (this.current.status !== 'ready') this.set({ status: 'error' }); }
  }

  retry = () => { this.set({ status: 'loading' }); void this.load(); };
  dismiss = () => this.set({ notice: null });
  notify(notice: Notice) { this.set({ notice }); }

  recordBatch(id: string) { this.past.push(id); this.future = []; this.syncHistory(); }
  resetHistory() { this.past = []; this.future = []; this.syncHistory(); }
  private syncHistory() { this.set({ canUndo: this.past.length > 0, canRedo: this.future.length > 0 }); }

  private find(id: string) { return this.current.scenes.find((scene) => scene.id === id); }
  private edit(scene: Scene, op: string, args: Record<string, unknown>): Op { return { op, target_id: scene.id, expected_rev: scene.rev, args }; }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    this.waiting += 1;
    this.set({ saving: true });
    const run = this.tail.then(task).finally(() => { this.waiting -= 1; if (this.waiting === 0) this.set({ saving: false }); });
    this.tail = run.catch(() => undefined);
    return run;
  }

  private write(build: () => Op[] | null): Promise<Outcome> {
    return this.enqueue<Outcome>(async () => {
      const ops = build();
      if (!ops) return 'rejected';
      try {
        const { version } = await this.client.doc(this.projectId);
        const sent = await this.client.batch(this.projectId, { base_version: version, batch_id: batchId(), ops });
        this.recordBatch(sent.batch_id);
        await this.load();
        return 'ok';
      } catch (error) {
        const failure = readFailure(error);
        if (failure.outcome === 'conflict') await this.load();
        this.notify(failure.notice);
        return failure.outcome;
      }
    });
  }

  undo() {
    return this.enqueue(async () => {
      const target = this.past.at(-1);
      if (!target) return;
      try {
        const result = await this.client.undo(this.projectId, { batch_id: target });
        this.past.pop();
        if ('needs_confirm' in result) this.notify(UNDO_OVERLAP); else this.future.push(result.batch_id);
      } catch (error) {
        const gone = error instanceof ApiError && GONE.includes(error.status) && !error.body.held;
        if (gone) this.past.pop();
        this.notify(gone ? UNDO_OVERLAP : readFailure(error).notice);
      }
      this.syncHistory();
      await this.load();
    });
  }

  redo() {
    return this.enqueue(async () => {
      const target = this.future.at(-1);
      if (!target) return;
      try {
        if (nextRedo((await this.client.history(this.projectId)).batches) !== target) { this.future = []; this.notify(REDO_OVERLAP); }
        else {
          const result = await this.client.redo(this.projectId);
          this.future.pop();
          if (!('needs_confirm' in result)) this.past.push(result.batch_id);
        }
      } catch (error) { this.notify(readFailure(error).notice); }
      this.syncHistory();
      await this.load();
    });
  }

  private boundaryOps(left: Scene, right: Scene, at: Rational) {
    return [this.edit(left, 'scene.update', { out_t: at }), this.edit(right, 'scene.update', { in_t: at })];
  }

  moveBoundary(leftId: string, rightId: string, at: Rational) {
    return this.write(() => {
      const left = this.find(leftId); const right = this.find(rightId);
      return left && right ? this.boundaryOps(left, right, at) : null;
    });
  }

  nudgeBoundary(leftId: string, rightId: string, frames: number, fps: Rational) {
    return this.write(() => {
      const left = this.find(leftId); const right = this.find(rightId);
      if (!left || !right) return null;
      const frameOf = (time: Rational) => Math.round((sec(time) * fps.num) / fps.den);
      const at = Math.min(frameOf(right.out_t) - 1, Math.max(frameOf(left.in_t) + 1, frameOf(left.out_t) + frames));
      return at === frameOf(left.out_t) ? null : this.boundaryOps(left, right, rat(at * fps.den, fps.num));
    });
  }

  split(id: string, at: Rational) {
    return this.write(() => {
      const scene = this.find(id);
      return scene && cutsInside(scene, at) ? [this.edit(scene, 'scene.split', { at_t: at })] : null;
    });
  }

  splitAt(at: Rational) {
    return this.write(() => {
      const scene = this.current.scenes.find((candidate) => cutsInside(candidate, at));
      return scene ? [this.edit(scene, 'scene.split', { at_t: at })] : null;
    });
  }

  mergeBoundary(index: number) {
    const leftId = this.current.scenes[index]?.id; const rightId = this.current.scenes[index + 1]?.id;
    return this.write(() => {
      const left = leftId ? this.find(leftId) : undefined;
      return left && rightId && this.find(rightId) ? [this.edit(left, 'scene.merge', { other_id: rightId })] : null;
    });
  }

  mergeWithPrevious(id: string) {
    return this.mergeBoundary(this.current.scenes.findIndex((scene) => scene.id === id) - 1);
  }

  label(id: string, label: string | null, tags: string[]) {
    return this.write(() => {
      const scene = this.find(id);
      return scene ? [this.edit(scene, 'scene.label', { label, tags })] : null;
    });
  }
}
