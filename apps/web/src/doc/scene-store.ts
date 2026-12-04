import { api } from '../api';
import { batchId, readFailure } from './batch';
import { Emitter } from './emitter';
import type { Notice, Op, Outcome, Rational, Scene } from './types';

export type SceneApi = { scenes: (mediaId: string) => Promise<Scene[]>; doc: (projectId: string) => Promise<{ version: number }>; batch: typeof api.batch };
export const sceneApi: SceneApi = { scenes: api.mediaScenes, doc: api.doc, batch: api.batch };
export type SceneState = { status: 'loading' | 'ready' | 'error'; scenes: Scene[]; notice: Notice | null; saving: boolean };

export class SceneStore extends Emitter<SceneState> {
  constructor(readonly mediaId: string, readonly projectId: string, private readonly client: SceneApi = sceneApi) {
    super({ status: 'loading', scenes: [], notice: null, saving: false });
  }

  async load() {
    try { this.set({ status: 'ready', scenes: await this.client.scenes(this.mediaId) }); } catch { if (this.current.status !== 'ready') this.set({ status: 'error' }); }
  }

  retry = () => { this.set({ status: 'loading' }); void this.load(); };
  dismiss = () => this.set({ notice: null });

  private find(id: string) { return this.current.scenes.find((scene) => scene.id === id); }
  private edit(scene: Scene, op: string, args: Record<string, unknown>): Op { return { op, target_id: scene.id, expected_rev: scene.rev, args }; }

  async apply(ops: Op[]): Promise<Outcome> {
    this.set({ saving: true });
    try {
      const { version } = await this.client.doc(this.projectId);
      await this.client.batch(this.projectId, { base_version: version, batch_id: batchId(), ops });
      await this.load();
      return 'ok';
    } catch (error) {
      const failure = readFailure(error);
      if (failure.outcome === 'conflict') await this.load();
      this.set({ notice: failure.notice });
      return failure.outcome;
    } finally { this.set({ saving: false }); }
  }

  moveBoundary(leftId: string, rightId: string, at: Rational) {
    const left = this.find(leftId); const right = this.find(rightId);
    if (!left || !right) return Promise.resolve<Outcome>('rejected');
    return this.apply([this.edit(left, 'scene.update', { out_t: at }), this.edit(right, 'scene.update', { in_t: at })]);
  }

  split(id: string, at: Rational) {
    const scene = this.find(id);
    return scene ? this.apply([this.edit(scene, 'scene.split', { at_t: at })]) : Promise.resolve<Outcome>('rejected');
  }

  mergeWithPrevious(id: string) {
    const index = this.current.scenes.findIndex((scene) => scene.id === id);
    if (index <= 0) return Promise.resolve<Outcome>('rejected');
    return this.apply([this.edit(this.current.scenes[index - 1], 'scene.merge', { other_id: id })]);
  }

  label(id: string, label: string | null, tags: string[]) {
    const scene = this.find(id);
    return scene ? this.apply([this.edit(scene, 'scene.label', { label, tags })]) : Promise.resolve<Outcome>('rejected');
  }
}
