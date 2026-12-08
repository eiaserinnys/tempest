import { useCallback, useEffect, useState } from 'react';
import type { Outcome } from '../doc/types';

export type Find = () => HTMLElement | null | undefined;

export const itemElement = (id: string): Find => () =>
  document.querySelector<HTMLElement>(`[data-cut="${id}"] .clip-body, [data-cell="${id}"] .cell-body, [data-clip="${id}"], [data-slate="${id}"]`);

export const nearestElement = ({ start, track }: { start: number; track: number | string }): Find => () => {
  const inLane = (lane: string) => [...document.querySelectorAll<HTMLElement>(`.tl-lane[data-track="${CSS.escape(lane)}"] button[data-start]`)]
    .sort((a, b) => Math.abs(Number(a.dataset.start) - start) - Math.abs(Number(b.dataset.start) - start))[0];
  if (typeof track === 'string') return inLane(track) ?? document.querySelector<HTMLElement>(`.tl-head[data-track="${CSS.escape(track)}"] button`);
  for (let below = track; below >= 1; below -= 1) {
    const found = inLane(`V${below}`);
    if (found) return found;
  }
  return null;
};

export function useEditFocus(rendered: unknown, options?: FocusOptions) {
  const [next, setNext] = useState<{ find: Find } | null>(null);
  useEffect(() => {
    if (!next) return;
    next.find()?.focus(options);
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
