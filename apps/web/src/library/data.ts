import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type CategoryLibrary, type Media, type Use } from '../api';
import { batchId, readFailure } from '../doc/batch';
import { sec } from '../doc/time';
import type { MediaViews, Notice, Scene } from '../doc/types';
import { useJobProgress } from './jobs';
import { categoryLibraryCache, projectLibraryCache, thumbStripCache } from './state';
export type { Use };
export type LibraryData = {
  status: 'loading' | 'error' | 'ready'; media: Media[]; scenes: CategoryLibrary['scenes'];
  uses: Map<string, Use[]>; detecting: ReadonlySet<string>; activeJobs: CategoryLibrary['jobs']; notice: Notice | null;
};

const loaded = (found: CategoryLibrary) => ({ status: 'ready' as const, media: found.media, scenes: found.scenes, uses: new Map(Object.entries(found.uses)), detecting: new Set(found.detecting), activeJobs: found.jobs });

function startingData(categoryId: string | null): LibraryData & { categoryId: string | null } {
  const cached = categoryId ? categoryLibraryCache.get(categoryId) : undefined;
  return { categoryId, notice: null, ...(cached ? loaded(cached) : { status: 'loading', media: [], scenes: [], uses: new Map(), detecting: new Set(), activeJobs: {} }) };
}

function viewsOf(scenes: CategoryLibrary['scenes'], strips: ReadonlyMap<string, MediaViews['thumbs']>) {
  const views = new Map<string, MediaViews>();
  for (const { media, id, thumb_url, clip_url } of scenes) {
    const view = views.get(media) ?? { proxy_url: null, pts_url: null, thumbs: strips.get(media) ?? [], scenes: [] };
    view.scenes.push({ id, thumb_url, clip_url });
    views.set(media, view);
  }
  return views;
}

function useThumbStrips() {
  const [strips, setStrips] = useState<ReadonlyMap<string, MediaViews['thumbs']>>(() => new Map(thumbStripCache));
  const asked = useRef(new Set(thumbStripCache.keys()));
  const ensureThumbs = useCallback((mediaId: string) => {
    if (asked.current.has(mediaId)) return;
    asked.current.add(mediaId);
    void api.mediaThumbs(mediaId).then(({ thumbs }) => {
      if (thumbs.length === 0) { asked.current.delete(mediaId); return; }
      thumbStripCache.set(mediaId, thumbs);
      setStrips((old) => new Map(old).set(mediaId, thumbs));
    }, () => { asked.current.delete(mediaId); });
  }, []);
  return { strips, ensureThumbs };
}

export function useLibraryData(categoryId: string | null) {
  const [data, setData] = useState(() => startingData(categoryId));
  if (data.categoryId !== categoryId) setData(startingData(categoryId));
  const generation = useRef(0);
  const load = useCallback(async () => {
    if (!categoryId) return;
    const mine = ++generation.current;
    try {
      const found = await api.categoryLibrary(categoryId);
      if (mine !== generation.current) return;
      categoryLibraryCache.set(categoryId, found);
      setData((old) => ({ ...old, ...loaded(found) }));
    } catch {
      if (mine === generation.current) setData((old) => (old.status === 'ready' ? old : { ...old, status: 'error' }));
    }
  }, [categoryId]);

  useEffect(() => { void load(); }, [load]);

  const jobs = useJobProgress(data.media, () => void load(), data.activeJobs);
  const { strips, ensureThumbs } = useThumbStrips();
  const views = useMemo(() => viewsOf(data.scenes, strips), [data.scenes, strips]);

  const editScene = useCallback(async (scene: Scene, args: Record<string, unknown>) => {
    const media = data.media.find((m) => m.id === scene.media);
    if (!media) return;
    try {
      const { version } = await api.doc(media.project_id);
      await api.batch(media.project_id, { base_version: version, batch_id: batchId(), ops: [{ op: 'scene.label', target_id: scene.id, expected_rev: scene.rev, args }] });
      await load();
    } catch (error) {
      const failure = readFailure(error);
      if (failure.outcome === 'conflict') await load();
      setData((old) => ({ ...old, notice: failure.notice }));
      throw error;
    }
  }, [data.media, load]);

  const reprocess = useCallback(async (mediaId: string) => {
    try {
      await api.retryMedia(mediaId);
      setData((old) => ({ ...old, media: old.media.map((m) => (m.id === mediaId ? { ...m, status: 'transcoding' } : m)) }));
    } catch (error) {
      const busy = error instanceof ApiError && error.status === 409;
      setData((old) => ({ ...old, notice: busy ? { kind: 'rejected', text: '이미 처리 중이에요' } : readFailure(error).notice }));
    }
    void load();
  }, [load]);

  const retry = () => {
    if (categoryId) categoryLibraryCache.delete(categoryId);
    setData(startingData(categoryId));
    void load();
  };

  return { data: { ...data, views }, ensureThumbs, jobs, retry, editScene, reprocess, dismiss: () => setData((old) => ({ ...old, notice: null })) };
}

export const sceneLength = (scene: Scene) => sec(scene.out_t) - sec(scene.in_t);
export function sceneThumb(views: Map<string, MediaViews>, scene: Scene) {
  return views.get(scene.media)?.scenes.find((s) => s.id === scene.id)?.thumb_url ?? null;
}
export function sceneClip(views: Map<string, MediaViews>, scene: Scene) {
  return views.get(scene.media)?.scenes.find((s) => s.id === scene.id)?.clip_url ?? null;
}

export type LengthBand = 'all' | 'short' | 'mid' | 'long';
export const LENGTHS: Record<LengthBand, { label: string; min?: number; max?: number }> = {
  all: { label: '전체' }, short: { label: '~2초', max: 2 }, mid: { label: '2~5초', min: 2, max: 5 }, long: { label: '5초~', min: 5 },
};
export type SceneFilter = { text: string; tags: string[]; length: LengthBand; media: Set<string> };
export function matchScene(scene: Scene, filter: SceneFilter, mediaName: string) {
  if (!filter.media.has(scene.media)) return false;
  const length = sceneLength(scene); const band = LENGTHS[filter.length];
  if (band.min !== undefined && length < band.min) return false;
  if (band.max !== undefined && length > band.max) return false;
  if (filter.tags.some((tag) => !scene.tags.includes(tag))) return false;
  const needle = filter.text.trim().toLowerCase();
  return !needle || (scene.label ?? '').toLowerCase().includes(needle) || scene.tags.some((tag) => tag.toLowerCase().includes(needle)) || mediaName.toLowerCase().includes(needle);
}

export const USED_REASON = '타임라인에서 쓰는 소스라 뺄 수 없어요';
type Held = { projectId: string | null; status: 'loading' | 'error' | 'ready'; used: Map<string, boolean> };

function cachedHeld(projectId: string | null): Held | null {
  const used = projectId ? projectLibraryCache.get(projectId) : undefined;
  return used ? { projectId, status: 'ready', used } : null;
}

export function useProjectLibrary(projectId: string | null) {
  const [held, setHeld] = useState<Held>(() => cachedHeld(projectId) ?? { projectId: null, status: 'loading', used: new Map() });
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const mine = ++generation.current;
    if (!projectId) return;
    try {
      const items = await api.library(projectId);
      if (mine !== generation.current) return;
      const used = new Map(items.map((item) => [item.id, item.used]));
      projectLibraryCache.set(projectId, used);
      setHeld({ projectId, status: 'ready', used });
      setLoadFailed(false);
    } catch {
      if (mine !== generation.current) return;
      setHeld({ projectId, status: 'error', used: new Map() });
      setLoadFailed(true);
    }
  }, [projectId]);
  useEffect(() => { setNotice(null); setLoadFailed(false); void load(); }, [load]);

  const change = async (mediaIds: string[], request: () => Promise<unknown>, failure: string) => {
    setPending((old) => new Set([...old, ...mediaIds]));
    setNotice(null);
    try {
      await request();
    } catch (error) {
      const used = error instanceof ApiError && error.body.used === true;
      setNotice({ kind: 'rejected', text: used ? USED_REASON : failure });
    }
    await load();
    setPending((old) => new Set([...old].filter((id) => !mediaIds.includes(id))));
  };

  const current = held.projectId === projectId ? held : cachedHeld(projectId);
  return {
    status: current?.status ?? 'loading', used: current?.used ?? new Map<string, boolean>(), pending, loadFailed,
    notice: loadFailed ? { kind: 'failed', text: '담은 소스를 불러오지 못했어요' } as Notice : notice,
    add: (mediaIds: string[]) => { if (projectId) void change(mediaIds, () => api.libraryAdd(projectId, mediaIds), '담지 못했어요'); },
    remove: (mediaId: string) => { if (projectId) void change([mediaId], () => api.libraryRemove(projectId, mediaId), '빼지 못했어요'); },
    retry: () => { setLoadFailed(false); setHeld((old) => ({ ...old, status: 'loading' })); void load(); },
    dismiss: () => { setLoadFailed(false); setNotice(null); },
  };
}
export type ProjectLibrary = ReturnType<typeof useProjectLibrary>;
