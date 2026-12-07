import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AudioClip, Cut, Edit, EditDoc, Rational } from '../doc/types';
import { Geometry } from './layout';
import { slip, slipFit } from './ops';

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

const movedTo = <T extends { seq_in: number; seq_out: number }>(item: T, seqIn: number): T => ({ ...item, seq_in: seqIn, seq_out: seqIn + item.seq_out - item.seq_in });

function shifted(doc: EditDoc, pending: Pending | null): EditDoc {
  if (!pending) return doc;
  if (doc.cuts.some((cut) => cut.id === pending.id)) return { ...doc, cuts: doc.cuts.map((cut) => (cut.id === pending.id ? { ...movedTo(cut, pending.seqIn), slot: null } : cut)) };
  if (doc.audio.clips.some((clip) => clip.id === pending.id)) return { ...doc, audio: { ...doc.audio, clips: doc.audio.clips.map((clip) => (clip.id === pending.id ? movedTo(clip, pending.seqIn) : clip)) } };
  return doc;
}

type Save<T> = (item: T, seqIn: number) => Promise<unknown> | void;
export type Nudge = { view: EditDoc; moving: string | null; push: (id: string, delta: number) => void; flush: () => Promise<unknown> };

export function useSlip(fps: Rational, send: (edit: Edit) => Promise<unknown>, onLimit: () => void) {
  const open = useRef<{ id: string; frames: number; presses: number } | null>(null);
  const sent = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef({ fps, send, onLimit });
  latest.current = { fps, send, onLimit };

  const push = useCallback((id: string, frames: number, duration: number | null) => {
    if (open.current?.id === id) { open.current.frames += frames; open.current.presses += 1; return; }
    const waiting = { id, frames, presses: 1 };
    open.current = waiting;
    sent.current = latest.current.send((doc) => {
      if (open.current === waiting) open.current = null;
      const cut = doc.cuts.find((c) => c.id === waiting.id);
      if (!cut || !waiting.frames) return null;
      const fitted = waiting.presses > 1 ? slipFit(cut, waiting.frames, latest.current.fps, duration) : waiting.frames;
      if (fitted !== waiting.frames) latest.current.onLimit();
      return fitted ? [slip(cut, fitted, latest.current.fps)] : null;
    });
  }, []);
  const settle = useCallback((): Promise<unknown> => { open.current = null; return sent.current; }, []);
  return { push, settle };
}

export function useNudge(stored: EditDoc, current: () => EditDoc, commit: Save<Cut>, commitClip?: Save<AudioClip>): Nudge {
  const [pending, setPending] = useState<Pending | null>(null);
  const target = useRef<Pending | null>(null);
  const dirty = useRef(false);
  const timer = useRef(0);
  const busy = useRef<Promise<unknown> | null>(null);
  const latest = useRef({ current, commit, commitClip });
  latest.current = { current, commit, commitClip };

  const flush = useCallback((): Promise<unknown> => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return busy.current ?? Promise.resolve();
    dirty.current = false;
    const sent = target.current!;
    const run = async () => {
      const doc = latest.current.current();
      const cut = doc.cuts.find((c) => c.id === sent.id);
      const clip = doc.audio.clips.find((c) => c.id === sent.id);
      if (cut && cut.seq_in !== sent.seqIn) await latest.current.commit(cut, sent.seqIn);
      if (clip && clip.seq_in !== sent.seqIn) await latest.current.commitClip?.(clip, sent.seqIn);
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
    const item = cut ?? (latest.current.commitClip && doc.audio.clips.find((c) => c.id === id));
    if (!item) return;
    const seqIn = (target.current?.id === id ? target.current.seqIn : item.seq_in) + delta;
    if (seqIn < 0 || (cut && !new Geometry(doc).free(seqIn, seqIn + cut.seq_out - cut.seq_in, id, cut.track ?? 1))) return;
    if (dirty.current && target.current!.id !== id) void flush();
    target.current = { id, seqIn };
    dirty.current = true;
    setPending(target.current);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), NUDGE_IDLE_MS);
  }, [flush]);

  useEffect(() => () => { void flush(); }, [flush]);
  const view = useMemo(() => shifted(stored, pending), [stored, pending]);
  return { view, moving: pending?.id ?? null, push, flush };
}
