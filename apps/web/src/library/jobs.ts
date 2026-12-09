import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type JobView, type Media } from '../api';
import type { Scene } from '../doc/types';
import { useProjectEvents, type ProjectEvent } from '../hooks';
import { isProcessing } from './model';

const MAX_STREAMS = 3;
const SETTLE_MS = { fetched: 300, seeded: 800 };
const STAGE: Record<string, string> = { probe: '살펴보는 중', thumbs: '썸네일 만드는 중', proxy: '저해상도본 만드는 중', scene_detect: '씬 찾는 중', scene_clip: '씬 클립 만드는 중', peaks: '파형 만드는 중', audio_proxy: '미리듣기본 만드는 중' };
export type JobProgress = { kind: string; progress: number; status: string };
export const progressPercent = (job: JobProgress) => Math.round(job.progress * 100);
export const progressLabel = (job: JobProgress) => `${STAGE[job.kind] ?? job.kind} ${progressPercent(job)}%`;

export const isDetecting = (jobs: JobView[]) => jobs.some((job) => job.kind === 'scene_detect' && (job.status === 'queued' || job.status === 'running'));
export const changesScenes = (job: { kind: string; status: string }) => (job.status === 'done' && ['proxy', 'audio_proxy', 'scene_detect', 'scene_clip'].includes(job.kind))
  || (job.status === 'failed' && job.kind === 'scene_detect');
export async function detectingAmong(media: Pick<Media, 'id' | 'kind' | 'status'>[], scenes: Pick<Scene, 'media'>[]) {
  const scened = new Set(scenes.map((scene) => scene.media));
  const bare = media.filter((m) => m.kind === 'video' && m.status === 'ready' && !scened.has(m.id));
  const found = await Promise.all(bare.map((m) => api.mediaJobs(m.id).then((jobs) => (isDetecting(jobs) ? m.id : null), () => null)));
  return new Set(found.filter((id) => id !== null));
}

export function useJobProgress(media: Media[], onSettled: () => void, seed?: Record<string, JobProgress>) {
  const [jobs, setJobs] = useState<Map<string, JobProgress>>(new Map());
  const processing = media.filter(isProcessing);
  const key = seed ? '' : processing.map((m) => m.id).sort().join(',');
  const settleMs = seed ? SETTLE_MS.seeded : SETTLE_MS.fetched;
  useEffect(() => { if (seed) setJobs(new Map(Object.entries(seed))); }, [seed]);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    void Promise.all(key.split(',').map((id) => api.mediaJobs(id).then((list) => [id, list] as const, () => null))).then((entries) => {
      if (!alive) return;
      setJobs((old) => {
        const next = new Map(old);
        for (const entry of entries) {
          const running = entry?.[1].find((job) => job.status === 'running') ?? entry?.[1].find((job) => job.status === 'queued');
          if (entry && running) next.set(entry[0], { kind: running.kind, progress: running.progress, status: running.status });
        }
        return next;
      });
    });
    return () => { alive = false; };
  }, [key]);

  const settled = useRef(onSettled);
  settled.current = onSettled;
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const onEvent = useCallback((event: ProjectEvent) => {
    if (event.type !== 'job' || !event.job.media_id) return;
    const job = event.job; const mediaId = job.media_id!;
    setJobs((old) => new Map(old).set(mediaId, { kind: job.kind, progress: job.progress, status: job.status }));
    if (job.status === 'done' || job.status === 'failed') { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => settled.current(), settleMs); }
  }, [settleMs]);
  const working = seed ? media.filter((m) => !isProcessing(m) && m.id in seed) : [];
  useProjectEvents([...new Set([...processing, ...working].map((m) => m.project_id))].slice(0, MAX_STREAMS), onEvent);
  return jobs;
}
