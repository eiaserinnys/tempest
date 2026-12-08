import { useMemo, useSyncExternalStore } from 'react';
import { api } from '../api';
import { useStore } from '../hooks';
import { readFailure } from './batch';
import { Emitter } from './emitter';
import type { Notice, Scene } from './types';

export type LikeApi = Pick<typeof api, 'likeScene'>;
type Likes = { liked: ReadonlyMap<string, boolean>; notice: Notice | null };

export class LikeStore extends Emitter<Likes> {
  private confirmed = new Map<string, boolean>();
  private sending = new Set<string>();

  constructor(private readonly client: LikeApi = api) { super({ liked: new Map(), notice: null }); }

  of(scene: Scene) { return this.current.liked.get(scene.id) ?? scene.liked; }

  dismiss = () => this.set({ notice: null });

  toggle(scene: Scene) {
    const next = !this.of(scene);
    if (!this.sending.has(scene.id)) this.confirmed.set(scene.id, !next);
    this.set({ notice: null });
    this.show(scene.id, next);
    return this.flush(scene.id);
  }

  private show(id: string, liked: boolean) { this.set({ liked: new Map(this.current.liked).set(id, liked) }); }

  private async flush(id: string) {
    if (this.sending.has(id)) return;
    this.sending.add(id);
    try {
      while (this.current.liked.get(id) !== this.confirmed.get(id)) {
        const saved = await this.client.likeScene(id, this.current.liked.get(id)!);
        this.confirmed.set(id, saved.liked);
      }
    } catch (error) {
      this.show(id, this.confirmed.get(id)!);
      this.set({ notice: readFailure(error).notice });
    } finally {
      this.sending.delete(id);
    }
  }
}

export const likes = new LikeStore();

export const useLiked = (scene: Scene) => useSyncExternalStore(likes.subscribe, () => likes.of(scene));
export const useLikeNotice = () => useSyncExternalStore(likes.subscribe, () => likes.state.notice);

export function useLikedScenes(scenes: Scene[]) {
  const { liked } = useStore(likes);
  return useMemo(() => scenes.map((scene) => ({ ...scene, liked: liked.get(scene.id) ?? scene.liked })), [scenes, liked]);
}
