import { useCallback, useEffect, useState } from 'react';
import type { Outcome } from '../doc/types';

export type Find = () => HTMLElement | null | undefined;

export const itemElement = (id: string): Find => () =>
  document.querySelector<HTMLElement>(`[data-cut="${id}"] .clip-body, [data-cell="${id}"] .cell-body, [data-clip="${id}"], [data-slate="${id}"], .clip.cue[data-cue="${id}"]`);

export const nearestElement = ({ start, track, lane: kind }: { start: number; track: number | string; lane?: 'video' | 'audio' | 'text' }): Find => () => {
  const inLane = (lane: string, key = 'track') => [...document.querySelectorAll<HTMLElement>(`.tl-lane[data-${key}="${CSS.escape(lane)}"] button[data-start]`)]
    .sort((a, b) => Math.abs(Number(a.dataset.start) - start) - Math.abs(Number(b.dataset.start) - start))[0];
  if (kind === 'text') return inLane(String(track), 'lang') ?? document.querySelector<HTMLElement>('.tl-head.ruler-head');
  if (typeof track === 'string') return inLane(track) ?? document.querySelector<HTMLElement>(`.tl-head[data-track="${CSS.escape(track)}"] button`);
  for (let below = track; below >= 1; below -= 1) {
    const found = inLane(`V${below}`);
    if (found) return found;
  }
  return null;
};

export function focusKeepingTrack(element: HTMLElement | null | undefined) {
  const track = element?.closest('.tl');
  const left = track?.scrollLeft ?? 0;
  element?.focus();
  if (track) track.scrollLeft = left;
}

export function useEditFocus(rendered: unknown) {
  const [next, setNext] = useState<{ find: Find } | null>(null);
  useEffect(() => {
    if (!next) return;
    focusKeepingTrack(next.find());
    setNext(null);
  }, [next, rendered]);
  return useCallback((to: Find, saved?: Promise<Outcome>, back?: Find) => {
    let landed: HTMLElement | null | undefined;
    setNext({ find: () => (landed = to()) });
    if (!back) return;
    void saved?.then((outcome) => {
      if (outcome !== 'ok') setNext({ find: () => (document.activeElement === document.body || document.activeElement === landed ? back() : null) });
    });
  }, []);
}
