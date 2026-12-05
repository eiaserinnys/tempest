import type { Database } from '../db.js';
import type { ObjectStore } from '../store/types.js';
import type { SceneRow } from './scene-store.js';

type ViewableMedia = { id: string; pts_table_key: string | null; proxy: string | null; thumbs: string | null };

export const thumbKey = (prefix: string, second: number) => `${prefix}${String(second).padStart(6, '0')}.jpg`;

export async function mediaViews(db: Database, store: ObjectStore, media: ViewableMedia) {
  const proxy = media.proxy ? JSON.parse(media.proxy) as { key: string } : null;
  const thumbs = media.thumbs ? JSON.parse(media.thumbs) as { prefix: string; count: number; interval: number } : null;
  const scenes = db.prepare('SELECT id, clip_key, thumb_key FROM scenes WHERE media_id = ? AND (clip_key IS NOT NULL OR thumb_key IS NOT NULL) ORDER BY in_sec').all(media.id) as Pick<SceneRow, 'id' | 'clip_key' | 'thumb_key'>[];
  const sign = (key: string | null) => (key ? store.getUrl(key) : Promise.resolve(null));
  return {
    proxy_url: await sign(proxy?.key ?? null),
    pts_url: await sign(media.pts_table_key),
    thumbs: thumbs ? await Promise.all(Array.from({ length: thumbs.count }, async (_, index) => {
      const t = Math.round(index * thumbs.interval);
      return { t, url: await store.getUrl(thumbKey(thumbs.prefix, t)) };
    })) : [],
    scenes: await Promise.all(scenes.map(async (scene) => ({ id: scene.id, clip_url: await sign(scene.clip_key), thumb_url: await sign(scene.thumb_key) }))),
  };
}
