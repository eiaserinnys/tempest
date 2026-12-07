import { api, ApiError } from '../api';
import { batchId, readFailure } from './batch';
import { Emitter } from './emitter';
import { PendingEdits } from './pending';
import { applySceneEdits, cutsInside, moveOps, nudgeOps, nudgeStep, sceneOp } from './scene-edits';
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
  private confirmed: Scene[] = [];
  private requested = 0;
  private accepted = 0;
  private owed = 0;
  private readonly pending = new PendingEdits<Scene[]>({
    confirmed: () => ({ version: this.accepted, doc: this.confirmed }),
    reduce: applySceneEdits,
    send: (id, ops) => this.send(id, ops),
    reload: () => this.load(),
    failed: (error, ops) => this.fail(error, ops),
    changed: (listChanged) => this.set({ saving: this.pending.busy, ...(listChanged ? { scenes: this.pending.view() } : {}) }),
  });

  constructor(readonly mediaId: string, readonly projectId: string, private readonly client: SceneApi = sceneApi) {
    super({ status: 'loading', scenes: [], notice: null, saving: false, canUndo: false, canRedo: false });
  }

  async load() {
    const request = ++this.requested;
    try {
      const scenes = await this.client.scenes(this.mediaId);
      if (request < this.accepted) return;
      this.accepted = request;
      this.confirmed = scenes;
      this.pending.confirm(request);
      this.set({ status: 'ready', scenes: this.pending.view() });
    } catch { if (this.current.status !== 'ready') this.set({ status: 'error' }); }
  }

  retry = () => { this.set({ status: 'loading' }); void this.load(); };
  dismiss = () => this.set({ notice: null });
  notify(notice: Notice) { this.set({ notice }); }

  recordBatch(id: string) { this.past.push(id); this.future = []; this.syncHistory(); }
  resetHistory() { this.past = []; this.future = []; this.syncHistory(); }
  private syncHistory() { this.set({ canUndo: this.past.length > 0, canRedo: this.future.length > 0 }); }

  private async send(id: string, ops: Op[]) {
    const { version } = await this.client.doc(this.projectId);
    const sent = await this.client.batch(this.projectId, { base_version: version, batch_id: id, ops });
    this.recordBatch(sent.batch_id);
    this.owed = this.requested + 1;
    return { version: this.owed };
  }

  private fail(error: unknown, ops: Op[]) {
    const failure = readFailure(error, ops);
    this.notify(failure.notice);
    return failure.outcome;
  }

  private restructure(build: (scenes: Scene[]) => Op[] | null): Promise<Outcome> {
    return this.pending.barrier<Outcome>(async () => {
      if (this.accepted < this.owed) await this.load();
      const ops = build(this.confirmed);
      if (!ops) return 'rejected';
      try {
        await this.send(batchId(), ops);
        await this.load();
        return 'ok';
      } catch (error) {
        const outcome = this.fail(error, ops);
        await this.load();
        return outcome;
      }
    });
  }

  undo() {
    return this.pending.barrier(async () => {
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
    return this.pending.barrier(async () => {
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

  moveBoundary(leftId: string, rightId: string, at: Rational) {
    return this.pending.apply((scenes) => moveOps(scenes, leftId, rightId, at), { merge: `move:${rightId}` });
  }

  nudgeBoundary(leftId: string, rightId: string, frames: number, fps: Rational): Promise<Outcome> {
    const step = nudgeStep(this.current.scenes, leftId, rightId, frames, fps);
    if (!step) return Promise.resolve('rejected');
    return this.pending.apply((scenes, { amount }) => nudgeOps(scenes, leftId, rightId, amount, fps), { merge: `nudge:${rightId}`, amount: step, idle: true });
  }

  split(id: string, at: Rational) {
    return this.restructure((scenes) => {
      const scene = scenes.find((candidate) => candidate.id === id);
      return scene && cutsInside(scene, at) ? [sceneOp(scene, 'scene.split', { at_t: at })] : null;
    });
  }

  splitAt(at: Rational) {
    return this.restructure((scenes) => {
      const scene = scenes.find((candidate) => cutsInside(candidate, at));
      return scene ? [sceneOp(scene, 'scene.split', { at_t: at })] : null;
    });
  }

  mergeBoundary(index: number) {
    const leftId = this.current.scenes[index]?.id; const rightId = this.current.scenes[index + 1]?.id;
    return this.restructure((scenes) => {
      const left = scenes.find((scene) => scene.id === leftId);
      return left && scenes.some((scene) => scene.id === rightId) ? [sceneOp(left, 'scene.merge', { other_id: rightId })] : null;
    });
  }

  mergeWithPrevious(id: string) {
    return this.mergeBoundary(this.current.scenes.findIndex((scene) => scene.id === id) - 1);
  }

  label(id: string, label: string | null, tags: string[]) {
    return this.pending.apply((scenes) => {
      const scene = scenes.find((candidate) => candidate.id === id);
      return scene ? [sceneOp(scene, 'scene.label', { label, tags })] : null;
    });
  }
}
