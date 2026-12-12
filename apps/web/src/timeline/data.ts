import type { OpContext } from '@tempest/edit-doc';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type LibraryItem, type Media } from '../api';
import { probeOf, sec } from '../doc/time';
import type { Cut, EditDoc, MediaDetail, Scene } from '../doc/types';
import { useStore } from '../hooks';
import { editorListsCache, type EditorLists } from '../library/state';
import { cachedDetail, loadDetails, loadStrips, mediaCacheRevision, reloadDetail } from './media-cache';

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

const needsStrip = (cut: Cut, detail: MediaDetail | undefined, scenes: Scene[]) =>
  Boolean(detail?.thumbs) && cutThumb(cut, { ...detail!, views: { ...detail!.views, thumbs: [] } }, scenes) === null;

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

function useCutScenes(cuts: Cut[], library: LibraryItem[] | null) {
  const [found, setFound] = useState<Scene[]>([]);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!library) return;
    const listed = new Set(library.map((item) => item.id));
    for (const media of new Set(cuts.filter((c) => c.scene && !listed.has(c.media)).map((c) => c.media))) {
      if (asked.current.has(media)) continue;
      asked.current.add(media);
      api.mediaScenes(media).then((list) => setFound((old) => [...old, ...list]), () => asked.current.delete(media));
    }
  }, [cuts, library]);
  return found;
}

const NOTHING: EditorLists = { media: [], library: null, scenes: null, detecting: new Set() };

export function useEditorData(projectId: string, doc: EditDoc | null) {
  const [held] = useState(() => editorListsCache.get(projectId) ?? NOTHING);
  const [media, setMedia] = useState(held.media);
  const [library, setLibrary] = useState(held.library);
  const [libraryScenes, setLibraryScenes] = useState(held.scenes);
  const [detecting, setDetecting] = useState(held.detecting);
  const asked = useRef(new Set<string>());
  const askedStrips = useRef(new Set<string>());
  const [failed, setFailed] = useState(false);
  const cutScenes = useCutScenes(doc?.cuts ?? [], library);
  const keep = useCallback((lists: Partial<EditorLists>) => { editorListsCache.set(projectId, { ...(editorListsCache.get(projectId) ?? NOTHING), ...lists }); }, [projectId]);

  const fetchDetails = useCallback(async (ids: string[]) => {
    for (const id of ids) asked.current.add(id);
    try {
      const { found, detecting } = await loadDetails(ids);
      for (const id of ids) if (!found.has(id)) asked.current.delete(id);
      return detecting;
    } catch {
      for (const id of ids) asked.current.delete(id);
      return new Set<string>();
    }
  }, []);

  const reloadLibrary = useCallback(async () => {
    const [items, found] = await Promise.all([api.library(projectId).catch(() => null), api.searchScenes({ library: projectId, limit: 5000 }).catch(() => null)]);
    if (!items || !found) { setFailed(true); return; }
    const scened = new Set(found.map((scene) => scene.media));
    const bare = items.filter((item) => item.kind === 'video' && item.status === 'ready' && !scened.has(item.id)).map((item) => item.id);
    const waiting = bare.length ? await fetchDetails(bare) : new Set<string>();
    keep({ library: items, scenes: found, detecting: waiting });
    setLibrary(items); setLibraryScenes(found); setDetecting(waiting); setFailed(false);
  }, [projectId, keep, fetchDetails]);
  const reloadLists = useCallback(async () => {
    const [all] = await Promise.all([api.media().catch(() => null), reloadLibrary()]);
    if (all) { keep({ media: all }); setMedia(all); }
  }, [reloadLibrary, keep]);
  useEffect(() => { void reloadLists(); }, [reloadLists]);

  const libraryIds = useMemo(() => new Set((library ?? []).map((item) => item.id)), [library]);
  const files = useMemo(() => libraryVideos(library), [library]);
  const wantedKey = [...new Set([...(files ?? []).map((f) => f.id), ...(doc?.cuts.map((c) => c.media) ?? []), ...(doc?.audio.clips.map((c) => c.media) ?? [])])].sort().join(',');
  const wanted = useMemo(() => (wantedKey ? wantedKey.split(',') : []), [wantedKey]);
  useEffect(() => {
    const ids = wanted.filter((id) => !asked.current.has(id));
    if (ids.length) void fetchDetails(ids);
  }, [files, doc, wanted, fetchDetails]);
  const { count: revision } = useStore(mediaCacheRevision);
  const details = useMemo(() => new Map(wanted.flatMap((id) => {
    const detail = cachedDetail(id);
    return detail ? [[id, detail] as const] : [];
  })), [wanted, revision]);

  const scenes = useMemo(() => [...new Map([...(libraryScenes ?? []), ...cutScenes].map((s) => [s.id, s])).values()], [libraryScenes, cutScenes]);
  const wantStrips = useCallback((media: string[]) => {
    const ids = [...new Set(media)].filter((id) => !askedStrips.current.has(id));
    if (!ids.length) return;
    for (const id of ids) askedStrips.current.add(id);
    void loadStrips(ids).catch(() => { for (const id of ids) askedStrips.current.delete(id); });
  }, []);
  useEffect(() => {
    if (!doc || !libraryScenes) return;
    wantStrips(doc.cuts.filter((cut) => needsStrip(cut, details.get(cut.media), scenes)).map((cut) => cut.media));
  }, [doc, details, scenes, libraryScenes, wantStrips]);

  const refreshDetail = useCallback(async (id: string) => {
    asked.current.add(id);
    try {
      return await reloadDetail(id);
    } catch {
      asked.current.delete(id);
      return null;
    }
  }, []);
  return { media, files, libraryIds, libraryScenes, scenes, detecting, failed: failed && library === null, details, reloadLists, reloadLibrary, refreshDetail, wantStrips };
}
