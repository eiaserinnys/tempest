import type { Database } from '../db.js';
import type { ObjectStore } from '../store/types.js';
import type { SceneRow } from './scene-store.js';

type ViewableMedia = { id: string; pts_table_key: string | null; proxy: string | null; thumbs: string | null };

export const thumbKey = (prefix: string, second: number) => `${prefix}${String(second).padStart(6, '0')}.jpg`;

export const signedUrl = (store: ObjectStore, key: string | null) => (key ? store.getUrl(key) : Promise.resolve(null));

export async function thumbStrip(store: ObjectStore, media: Pick<ViewableMedia, 'thumbs'>) {
  if (!media.thumbs) return [];
  const { prefix, count, interval } = JSON.parse(media.thumbs) as { prefix: string; count: number; interval: number };
  return Promise.all(Array.from({ length: count }, async (_, index) => {
    const t = Math.round(index * interval);
    return { t, url: await store.getUrl(thumbKey(prefix, t)) };
  }));
}

export async function mediaViews(db: Database, store: ObjectStore, media: ViewableMedia) {
  const proxy = media.proxy ? JSON.parse(media.proxy) as { key: string } : null;
  const scenes = db.prepare('SELECT id, clip_key, thumb_key FROM scenes WHERE media_id = ? AND (clip_key IS NOT NULL OR thumb_key IS NOT NULL) ORDER BY in_sec').all(media.id) as Pick<SceneRow, 'id' | 'clip_key' | 'thumb_key'>[];
  return {
    proxy_url: await signedUrl(store, proxy?.key ?? null),
    pts_url: await signedUrl(store, media.pts_table_key),
    thumbs: await thumbStrip(store, media),
    scenes: await Promise.all(scenes.map(async (scene) => ({ id: scene.id, clip_url: await signedUrl(store, scene.clip_key), thumb_url: await signedUrl(store, scene.thumb_key) }))),
  };
}
