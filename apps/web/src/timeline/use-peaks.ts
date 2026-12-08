import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { AudioClip } from '../doc/types';
import { useProjectEvents, type ProjectEvent } from '../hooks';
import { loudestOf, type PeakMap } from './waveform';

const MAX_AWAY_STREAMS = 2;
export type Waves = ReadonlyMap<string, PeakMap>;

export function usePeaks(projectId: string, clips: AudioClip[], homeOf: (media: string) => string | undefined) {
  const [waves, setWaves] = useState<Waves>(new Map());
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const ask = useCallback((media: string) => {
    void api.peaks(media).then((answer) => {
      setWaiting((old) => {
        const next = new Set(old);
        if (answer.status === 'pending') next.add(media); else next.delete(media);
        return next;
      });
      if (answer.status === 'ready' && loudestOf(answer.peaks) > 0) setWaves((old) => new Map(old).set(media, answer));
    }, () => undefined);
  }, []);
  const key = [...new Set(clips.map((clip) => clip.media))].sort().join(',');
  useEffect(() => {
    for (const media of key ? key.split(',') : []) {
      if (asked.current.has(media)) continue;
      asked.current.add(media);
      ask(media);
    }
  }, [key, ask]);
  const onEvent = useCallback((event: ProjectEvent) => {
    if (event.type !== 'job' || event.job.kind !== 'peaks' || (event.job.status !== 'done' && event.job.status !== 'failed')) return;
    if (asked.current.has(event.job.media_id!)) ask(event.job.media_id!);
  }, [ask]);
  const away = [...waiting].map(homeOf).filter((home): home is string => home !== undefined && home !== projectId);
  useProjectEvents([...new Set(away)].slice(0, MAX_AWAY_STREAMS), onEvent);
  return { waves, onEvent };
}
