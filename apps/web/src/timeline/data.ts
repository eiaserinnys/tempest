import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Media } from '../api';
import { sec } from '../doc/time';
import type { Cut, EditDoc, MediaDetail, Scene } from '../doc/types';

export function cutThumb(cut: Cut, detail: MediaDetail | undefined, scenes: Scene[]) {
  if (!detail) return null;
  const views = detail.views;
  const direct = views.scenes.find((scene) => scene.id === cut.scene)?.thumb_url;
  if (direct) return direct;
  const time = sec(cut.src_in_t);
  const containing = scenes.find((scene) => scene.media === cut.media && sec(scene.in_t) <= time && time < sec(scene.out_t));
  const sceneThumb = views.scenes.find((scene) => scene.id === containing?.id)?.thumb_url;
  if (sceneThumb) return sceneThumb;
  const nearest = views.thumbs.reduce<(typeof views.thumbs)[number] | null>((best, thumb) => !best || Math.abs(thumb.t - time) < Math.abs(best.t - time) ? thumb : best, null);
  return nearest?.url ?? (detail.kind === 'image' ? detail.url : null);
}

export function useEditorData(categoryId: string | null, doc: EditDoc | null) {
  const [media, setMedia] = useState<Media[]>([]);
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [details, setDetails] = useState<Map<string, MediaDetail>>(new Map());
  const asked = useRef(new Set<string>());
  const [scenesFailed, setScenesFailed] = useState(false);

  const loadLists = useCallback(async () => {
    setScenesFailed(false);
    const [all, found] = await Promise.all([api.media().catch(() => null), categoryId ? api.searchScenes({ category: categoryId }).catch(() => null) : Promise.resolve([])]);
    if (all) setMedia(all);
    if (found) setScenes(found); else setScenesFailed(true);
  }, [categoryId]);
  useEffect(() => { void loadLists(); }, [loadLists]);

  const fetchDetail = useCallback(async (id: string, force = false) => {
    if (asked.current.has(id) && !force) return null;
    asked.current.add(id);
    try {
      const detail = await api.mediaDetail(id);
      setDetails((old) => new Map(old).set(id, detail));
      return detail;
    } catch {
      asked.current.delete(id);
      return null;
    }
  }, []);

  useEffect(() => {
    const wanted = new Set<string>([...(scenes ?? []).map((s) => s.media), ...(doc?.cuts.map((c) => c.media) ?? []), ...(doc?.audio.clips.map((c) => c.media) ?? [])]);
    for (const id of wanted) void fetchDetail(id);
  }, [scenes, doc, fetchDetail]);

  const refreshDetail = useCallback((id: string) => fetchDetail(id, true), [fetchDetail]);
  return { media, scenes, scenesFailed, details, reloadLists: loadLists, refreshDetail };
}
