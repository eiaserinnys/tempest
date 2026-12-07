import type { OpContext } from '@tempest/edit-doc';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type LibraryItem, type Media } from '../api';
import { probeOf, sec } from '../doc/time';
import { detectingAmong } from '../library/jobs';
import type { Cut, EditDoc, MediaDetail, Scene } from '../doc/types';

export function cutThumb(cut: Cut, detail: MediaDetail | undefined, scenes: Scene[]) {
  if (!detail) return null;
  const views = detail.views;
  const time = sec(cut.src_in_t);
  const own = scenes.find((scene) => scene.id === cut.scene);
  const movedAway = own !== undefined && (time < sec(own.in_t) || time >= sec(own.out_t));
  const direct = movedAway ? null : views.scenes.find((scene) => scene.id === cut.scene)?.thumb_url;
  if (direct) return direct;
  const containing = scenes.find((scene) => scene.media === cut.media && sec(scene.in_t) <= time && time < sec(scene.out_t));
  const sceneThumb = views.scenes.find((scene) => scene.id === containing?.id)?.thumb_url;
  if (sceneThumb) return sceneThumb;
  const nearest = views.thumbs.reduce<(typeof views.thumbs)[number] | null>((best, thumb) => !best || Math.abs(thumb.t - time) < Math.abs(best.t - time) ? thumb : best, null);
  return nearest?.url ?? (detail.kind === 'image' ? detail.url : null);
}

export function opContext(media: Media[], scenes: Scene[], details: ReadonlyMap<string, MediaDetail>): OpContext {
  const files = new Map<string, Media>([...media, ...details.values()].map((file) => [file.id, file]));
  const sceneById = new Map(scenes.map((scene) => [scene.id, scene]));
  return {
    media: (id) => { const file = files.get(id); return file && { duration: probeOf(file.probe)?.duration ?? null }; },
    scene: (id) => sceneById.get(id),
    music: (id) => { const music = files.get(id)?.music; return music ? JSON.parse(music) as { bpm: number; offset: number } : undefined; },
  };
}

export const libraryVideos = (library: LibraryItem[] | null) => library?.filter((item) => item.kind === 'video' && item.status !== 'uploading') ?? null;

function useCutScenes(cuts: Cut[]) {
  const [found, setFound] = useState<Scene[]>([]);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const media of new Set(cuts.filter((c) => c.scene).map((c) => c.media))) {
      if (asked.current.has(media)) continue;
      asked.current.add(media);
      api.mediaScenes(media).then((list) => setFound((old) => [...old, ...list]), () => asked.current.delete(media));
    }
  }, [cuts]);
  return found;
}

export function useEditorData(projectId: string, doc: EditDoc | null) {
  const [media, setMedia] = useState<Media[]>([]);
  const [library, setLibrary] = useState<LibraryItem[] | null>(null);
  const [libraryScenes, setLibraryScenes] = useState<Scene[] | null>(null);
  const [detecting, setDetecting] = useState<ReadonlySet<string>>(new Set());
  const [details, setDetails] = useState<Map<string, MediaDetail>>(new Map());
  const asked = useRef(new Set<string>());
  const [failed, setFailed] = useState(false);
  const cutScenes = useCutScenes(doc?.cuts ?? []);

  const reloadLibrary = useCallback(async () => {
    const [items, found] = await Promise.all([api.library(projectId).catch(() => null), api.searchScenes({ library: projectId, limit: 5000 }).catch(() => null)]);
    if (!items || !found) { setFailed(true); return; }
    const waiting = await detectingAmong(items, found);
    setLibrary(items); setLibraryScenes(found); setDetecting(waiting); setFailed(false);
  }, [projectId]);
  const reloadLists = useCallback(async () => {
    const [all] = await Promise.all([api.media().catch(() => null), reloadLibrary()]);
    if (all) setMedia(all);
  }, [reloadLibrary]);
  useEffect(() => { void reloadLists(); }, [reloadLists]);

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

  const files = useMemo(() => libraryVideos(library), [library]);
  useEffect(() => {
    const wanted = new Set<string>([...(files ?? []).map((f) => f.id), ...(doc?.cuts.map((c) => c.media) ?? []), ...(doc?.audio.clips.map((c) => c.media) ?? [])]);
    for (const id of wanted) void fetchDetail(id);
  }, [files, doc, fetchDetail]);

  const scenes = useMemo(() => [...new Map([...(libraryScenes ?? []), ...cutScenes].map((s) => [s.id, s])).values()], [libraryScenes, cutScenes]);
  const refreshDetail = useCallback((id: string) => fetchDetail(id, true), [fetchDetail]);
  return { media, files, libraryScenes, scenes, detecting, failed: failed && library === null, details, reloadLists, reloadLibrary, refreshDetail };
}
