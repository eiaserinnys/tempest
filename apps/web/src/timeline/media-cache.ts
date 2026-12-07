import { MEDIA_BATCH_LIMIT } from '@tempest/contracts';
import { api } from '../api';
import { Emitter } from '../doc/emitter';
import type { MediaDetail, MediaViews } from '../doc/types';
import { mediaDetailCache, thumbStripCache } from '../library/state';

class Revision extends Emitter<{ count: number }> {
  bump() { this.set({ count: this.current.count + 1 }); }
}
export const mediaCacheRevision = new Revision({ count: 0 });

const batches = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / MEDIA_BATCH_LIMIT) }, (_, index) => ids.slice(index * MEDIA_BATCH_LIMIT, (index + 1) * MEDIA_BATCH_LIMIT));
const keepStrip = (id: string, thumbs: MediaViews['thumbs']) => { if (thumbs.length) thumbStripCache.set(id, thumbs); };

export function cachedDetail(id: string): MediaDetail | undefined {
  const detail = mediaDetailCache.get(id);
  return detail && { ...detail, views: { ...detail.views, thumbs: thumbStripCache.get(id) ?? [] } };
}

export async function loadDetails(ids: string[]) {
  const answers = await Promise.all(batches(ids).map(api.mediaDetails));
  const found = new Map(answers.flatMap((answer) => answer.media).map((detail) => [detail.id, detail]));
  for (const id of ids) {
    const detail = found.get(id);
    if (detail) mediaDetailCache.set(id, detail);
    else mediaDetailCache.delete(id);
  }
  mediaCacheRevision.bump();
  return { found, detecting: new Set(answers.flatMap((answer) => answer.detecting)) };
}

export async function reloadDetail(id: string) {
  const detail = await api.mediaDetail(id);
  keepStrip(id, detail.views.thumbs);
  mediaDetailCache.set(id, detail);
  mediaCacheRevision.bump();
  return detail;
}

export async function loadStrips(ids: string[]) {
  const answers = await Promise.all(batches(ids).map(api.mediaStrips));
  for (const { thumbs } of answers) for (const [id, strip] of Object.entries(thumbs)) keepStrip(id, strip);
  mediaCacheRevision.bump();
}

const asking = new Set<string>();
export function ensureStrip(id: string) {
  if (thumbStripCache.has(id) || asking.has(id)) return;
  asking.add(id);
  void api.mediaThumbs(id).then(({ thumbs }) => { keepStrip(id, thumbs); mediaCacheRevision.bump(); }, () => undefined).finally(() => asking.delete(id));
}
