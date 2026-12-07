import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Media } from '../api';
import { useProjectEvents, type ProjectEvent } from '../hooks';
import { isProcessing } from './model';

const MAX_STREAMS = 3;
const SETTLE_MS = { fetched: 300, seeded: 800 };
const STAGE: Record<string, string> = { probe: '살펴보는 중', thumbs: '썸네일 만드는 중', proxy: '저해상도본 만드는 중', scene_detect: '씬 찾는 중', scene_clip: '씬 클립 만드는 중' };
export type JobProgress = { kind: string; progress: number; status: string };
export const progressPercent = (job: JobProgress) => Math.round(job.progress * 100);
export const progressLabel = (job: JobProgress) => `${STAGE[job.kind] ?? job.kind} ${progressPercent(job)}%`;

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
