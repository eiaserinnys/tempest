import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type Media, type Project } from '../api';
import { batchId, readFailure } from '../doc/batch';
import { sec } from '../doc/time';
import type { EditDoc, MediaViews, Notice, Scene } from '../doc/types';
import { useProjectEvents, type ProjectEvent } from '../hooks';
import { isProcessing } from './model';

const MAX_STREAMS = 3;
export type Use = { projectId: string; title: string; from: number; to: number };
export type JobProgress = { kind: string; progress: number; status: string };
export type LibraryData = {
  status: 'loading' | 'error' | 'ready'; media: Media[]; scenes: Scene[]; views: Map<string, MediaViews>;
  uses: Map<string, Use[]>; jobs: Map<string, JobProgress>; notice: Notice | null;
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
  const [data, setData] = useState<LibraryData>({ status: 'loading', media: [], scenes: [], views: new Map(), uses: new Map(), jobs: new Map(), notice: null });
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
      const details = await Promise.all(shown.map((m) => api.mediaDetail(m.id).then((d) => [m.id, d.views] as const, () => null)));
      const pending = await Promise.all(media.filter(isProcessing).map((m) => api.mediaJobs(m.id).then((jobs) => [m.id, jobs] as const, () => null)));
      if (mine !== generation.current) return;
      const jobs = new Map<string, JobProgress>();
      for (const entry of pending) {
        const running = entry?.[1].find((job) => job.status === 'running') ?? entry?.[1].find((job) => job.status === 'queued');
        if (entry && running) jobs.set(entry[0], { kind: running.kind, progress: running.progress, status: running.status });
      }
      setData((old) => ({ ...old, status: 'ready', media, scenes, views: new Map(details.filter((d) => d !== null)), uses: usesOf(projects, docs), jobs }));
    } catch {
      if (mine === generation.current) setData((old) => (old.status === 'ready' ? old : { ...old, status: 'error' }));
    }
  }, [categoryId, projects, projectIds]);

  useEffect(() => { setData((old) => ({ ...old, status: 'loading' })); void load(); }, [load]);

  const timer = useRef<number | undefined>(undefined);
  const onEvent = useCallback((event: ProjectEvent) => {
    if (event.type !== 'job' || !event.job.media_id) return;
    const job = event.job; const mediaId = job.media_id!;
    setData((old) => { const jobs = new Map(old.jobs); jobs.set(mediaId, { kind: job.kind, progress: job.progress, status: job.status }); return { ...old, jobs }; });
    if (job.status === 'done' || job.status === 'failed') { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void load(), 300); }
  }, [load]);
  const watched = useMemo(() => [...new Set(data.media.filter(isProcessing).map((m) => m.project_id))].slice(0, MAX_STREAMS), [data.media]);
  useProjectEvents(watched, onEvent);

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

  return { data, retry: () => { setData((old) => ({ ...old, status: 'loading' })); void load(); }, editScene, dismiss: () => setData((old) => ({ ...old, notice: null })) };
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
