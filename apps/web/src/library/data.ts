import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type Media, type Project } from '../api';
import { batchId, readFailure } from '../doc/batch';
import { sec } from '../doc/time';
import type { EditDoc, MediaViews, Notice, Scene } from '../doc/types';
import { detectingAmong, useJobProgress } from './jobs';
export type Use = { projectId: string; title: string; from: number; to: number };
export type LibraryData = {
  status: 'loading' | 'error' | 'ready'; media: Media[]; scenes: Scene[]; views: Map<string, MediaViews>;
  uses: Map<string, Use[]>; detecting: ReadonlySet<string>; notice: Notice | null;
};

function usesOf(projects: Project[], docs: (EditDoc | null)[]) {
  const uses = new Map<string, Use[]>();
  docs.forEach((doc, index) => {
    if (!doc) return;
    for (const cut of doc.cuts) {
      if (!cut.scene) continue;
      const list = uses.get(cut.scene) ?? [];
      list.push({ projectId: projects[index].id, title: projects[index].title, from: (cut.slot?.from_marker ?? -1) + 1, to: (cut.slot?.to_marker ?? -1) + 1 });
      uses.set(cut.scene, list);
    }
  });
  return uses;
}

export function useLibraryData(categoryId: string | null, projects: Project[]) {
  const [data, setData] = useState<LibraryData>({ status: 'loading', media: [], scenes: [], views: new Map(), uses: new Map(), detecting: new Set(), notice: null });
  const projectIds = useMemo(() => projects.map((p) => p.id), [projects]);
  const generation = useRef(0);
  const load = useCallback(async () => {
    if (!categoryId) return;
    const mine = ++generation.current;
    try {
      const [all, scenes, docs] = await Promise.all([
        api.media(), api.searchScenes({ category: categoryId }),
        Promise.all(projects.map((p) => api.doc(p.id).then((view) => view.doc, () => null))),
      ]);
      const media = all.filter((m) => projectIds.includes(m.project_id));
      const shown = media.filter((m) => m.kind === 'video' && m.status !== 'uploading');
      const [details, detecting] = await Promise.all([
        Promise.all(shown.map((m) => api.mediaDetail(m.id).then((d) => [m.id, d.views] as const, () => null))),
        detectingAmong(shown, scenes),
      ]);
      if (mine !== generation.current) return;
      setData((old) => ({ ...old, status: 'ready', media, scenes, views: new Map(details.filter((d) => d !== null)), uses: usesOf(projects, docs), detecting }));
    } catch {
      if (mine === generation.current) setData((old) => (old.status === 'ready' ? old : { ...old, status: 'error' }));
    }
  }, [categoryId, projects, projectIds]);

  useEffect(() => { setData((old) => ({ ...old, status: 'loading' })); void load(); }, [load]);

  const jobs = useJobProgress(data.media, () => void load(), data.detecting);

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

  return { data, jobs, retry: () => { setData((old) => ({ ...old, status: 'loading' })); void load(); }, editScene, reprocess, dismiss: () => setData((old) => ({ ...old, notice: null })) };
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

export function useProjectLibrary(projectId: string | null) {
  const [held, setHeld] = useState<Held>({ projectId: null, status: 'loading', used: new Map() });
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
      setHeld({ projectId, status: 'ready', used: new Map(items.map((item) => [item.id, item.used])) });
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

  const current = held.projectId === projectId ? held : null;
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
