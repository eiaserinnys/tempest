import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditOptions } from '../doc/editor-store';
import type { Merged } from '../doc/pending';
import type { Cut, Edit, EditDoc, Rational } from '../doc/types';
import { Geometry } from './layout';
import { leaveCell, moveClip, moveCut, slip, slipFit } from './ops';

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

export type Press = [Edit, EditOptions];

export function slipPress(id: string, frames: number, fps: Rational, duration: number | null, onLimit: () => void): Press {
  const target = (doc: EditDoc) => doc.cuts.find((cut) => cut.id === id);
  const fitted = (cut: Cut, { amount, presses }: Merged) => (presses > 1 ? slipFit(cut, amount, fps, duration) : amount);
  return [
    (doc, merged) => {
      const cut = target(doc);
      const count = cut && merged.amount ? fitted(cut, merged) : 0;
      return count ? [slip(cut!, count, fps)] : null;
    },
    {
      merge: `slip:${id}`, amount: frames, idle: true,
      sending: (doc, merged) => { const cut = target(doc); if (cut && merged.amount && fitted(cut, merged) !== merged.amount) onLimit(); },
    },
  ];
}

const fits = (doc: EditDoc, cut: Cut, seqIn: number) => new Geometry(doc).free(seqIn, seqIn + cut.seq_out - cut.seq_in, cut.id, cut.track ?? 1);

export function nudgePress(doc: EditDoc, id: string, delta: number): Press | null {
  const cut = doc.cuts.find((c) => c.id === id);
  const item = cut ?? doc.audio.clips.find((c) => c.id === id);
  if (!item || item.seq_in + delta < 0 || (cut && !fits(doc, cut, item.seq_in + delta))) return null;
  return [
    (base, { amount }) => {
      if (!amount) return null;
      const now = base.cuts.find((c) => c.id === id);
      if (now) {
        const target = { track: now.track ?? 1, slot: null, seqIn: now.seq_in + amount };
        return [moveCut(now, target), ...leaveCell(base, now, { ...target, end: now.seq_out + amount })];
      }
      const clip = base.audio.clips.find((c) => c.id === id);
      return clip ? [moveClip(clip, clip.seq_in + amount)] : null;
    },
    { merge: `nudge:${id}`, amount: delta, idle: true },
  ];
}

type Pending = { id: string; seqIn: number };

function shifted(doc: EditDoc, pending: Pending | null): EditDoc {
  if (!pending) return doc;
  return { ...doc, cuts: doc.cuts.map((cut) => (cut.id === pending.id ? { ...cut, seq_in: pending.seqIn, seq_out: pending.seqIn + cut.seq_out - cut.seq_in, slot: null } : cut)) };
}

export type Nudge = { view: EditDoc; push: (id: string, delta: number) => void; flush: () => Promise<unknown> };

export function useNudge(stored: EditDoc, current: () => EditDoc, commit: (cut: Cut, seqIn: number) => Promise<unknown> | void): Nudge {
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
    if (seqIn < 0 || !fits(doc, cut, seqIn)) return;
    if (dirty.current && target.current!.id !== id) void flush();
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
