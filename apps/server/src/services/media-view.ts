import type { Database } from '../db.js';
import type { ObjectStore } from '../store/types.js';
import type { SceneRow } from './scene-store.js';

type ViewableMedia = { id: string; pts_table_key: string | null; proxy: string | null; audio_proxy_key: string | null; thumbs: string | null };

export const thumbKey = (prefix: string, second: number) => `${prefix}${String(second).padStart(6, '0')}.jpg`;

export function fallbackThumbKey(thumbsJson: string | null, second: number): string | null {
  if (!thumbsJson) return null;
  const { prefix, count, interval } = JSON.parse(thumbsJson) as { prefix: string; count: number; interval: number };
  if (count <= 0 || interval <= 0) return null;
  const nearest = Math.min(Math.max(0, Math.round(second / interval)), count - 1);
  return thumbKey(prefix, Math.round(nearest * interval));
}

export const signedUrl = (store: ObjectStore, key: string | null) => (key ? store.getUrl(key) : Promise.resolve(null));

export async function thumbStrip(store: ObjectStore, media: Pick<ViewableMedia, 'thumbs'>) {
  if (!media.thumbs) return [];
  const { prefix, count, interval } = JSON.parse(media.thumbs) as { prefix: string; count: number; interval: number };
  return Promise.all(Array.from({ length: count }, async (_, index) => {
    const t = Math.round(index * interval);
    return { t, url: await store.getUrl(thumbKey(prefix, t)) };
  }));
}

export async function mediaViews(db: Database, store: ObjectStore, media: ViewableMedia, { strip = true } = {}) {
  const proxy = media.proxy ? JSON.parse(media.proxy) as { key: string } : null;
  const scenes = (db.prepare('SELECT id, in_sec, len_sec, clip_key, thumb_key FROM scenes WHERE media_id = ? ORDER BY in_sec').all(media.id) as Pick<SceneRow, 'id' | 'in_sec' | 'len_sec' | 'clip_key' | 'thumb_key'>[])
    .map((scene) => ({ ...scene, thumb: scene.thumb_key ?? fallbackThumbKey(media.thumbs, scene.in_sec + scene.len_sec / 2) }))
    .filter((scene) => scene.clip_key || scene.thumb);
  return {
    proxy_url: await signedUrl(store, proxy?.key ?? null),
    audio_proxy_url: await signedUrl(store, media.audio_proxy_key),
    pts_url: await signedUrl(store, media.pts_table_key),
    thumbs: strip ? await thumbStrip(store, media) : [],
    scenes: await Promise.all(scenes.map(async (scene) => ({ id: scene.id, clip_url: await signedUrl(store, scene.clip_key), thumb_url: await signedUrl(store, scene.thumb) }))),
  };
}
