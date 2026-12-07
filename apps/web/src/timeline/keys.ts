import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Cut, EditDoc } from '../doc/types';
import { Geometry } from './layout';

const KEY_BLOCK = 'input, textarea, [role=menu], [role=alertdialog], dialog, [role=radio], [role=slider], [role=separator], .knob';
const NUDGE_IDLE_MS = 300;

export type FrameKey = { kind: 'playhead' | 'nudge'; delta: number };

export function frameKey(event: KeyboardEvent): FrameKey | null {
  if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.altKey) return null;
  if ((event.target as HTMLElement).closest(KEY_BLOCK)) return null;
  const dir = event.key === 'ArrowRight' ? 1 : -1;
  if (event.ctrlKey || event.metaKey) return { kind: 'nudge', delta: dir };
  return { kind: 'playhead', delta: dir * (event.shiftKey ? 10 : 1) };
}

export const clampFrame = (frame: number, end: number) => Math.min(end, Math.max(0, frame));

type Pending = { id: string; seqIn: number };

function shifted(doc: EditDoc, pending: Pending | null): EditDoc {
  const at = pending ? doc.cuts.findIndex((cut) => cut.id === pending.id) : -1;
  if (!pending || at < 0) return doc;
  const cut = doc.cuts[at];
  const cuts = doc.cuts.slice();
  cuts[at] = { ...cut, seq_in: pending.seqIn, seq_out: pending.seqIn + cut.seq_out - cut.seq_in, slot: null };
  return { ...doc, cuts };
}

export type CutNudge = { view: EditDoc; push: (id: string, delta: number) => void; flush: () => Promise<unknown> };

export function useCutNudge(stored: EditDoc, current: () => EditDoc, commit: (cut: Cut, seqIn: number) => Promise<unknown> | void): CutNudge {
  const [pending, setPending] = useState<Pending | null>(null);
  const target = useRef<Pending | null>(null);
  const dirty = useRef(false);
  const timer = useRef(0);
  const busy = useRef<Promise<unknown> | null>(null);
  const latest = useRef({ current, commit });
  latest.current = { current, commit };

  const flush = useCallback((): Promise<unknown> => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return busy.current ?? Promise.resolve();
    dirty.current = false;
    const sent = target.current!;
    const run = async () => {
      const cut = latest.current.current().cuts.find((c) => c.id === sent.id);
      if (cut && cut.seq_in !== sent.seqIn) await latest.current.commit(cut, sent.seqIn);
      if (!dirty.current) { target.current = null; setPending(null); }
    };
    const next = busy.current ? busy.current.then(run) : run();
    busy.current = next;
    void next.finally(() => { if (busy.current === next) busy.current = null; });
    return next;
  }, []);

  const push = useCallback((id: string, delta: number) => {
    const doc = latest.current.current();
    const cut = doc.cuts.find((c) => c.id === id);
    if (!cut) return;
    const seqIn = (target.current?.id === id ? target.current.seqIn : cut.seq_in) + delta;
    if (seqIn < 0 || !new Geometry(doc).free(seqIn, seqIn + cut.seq_out - cut.seq_in, id, cut.track ?? 1)) return;
    target.current = { id, seqIn };
    dirty.current = true;
    setPending(target.current);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), NUDGE_IDLE_MS);
  }, [flush]);

  useEffect(() => () => { void flush(); }, [flush]);
  const view = useMemo(() => shifted(stored, pending), [stored, pending]);
  return { view, push, flush };
}
