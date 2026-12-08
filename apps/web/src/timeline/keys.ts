import type { EditOptions } from '../doc/editor-store';
import type { Merged } from '../doc/pending';
import type { Cut, Edit, EditDoc, Rational } from '../doc/types';
import { cuesOf } from '../shorts/local-ops';
import { Geometry } from './layout';
import { leaveCell, moveClip, moveCut, onText, slipFit, timeCue } from './ops';
import { slipOps, syncSounds } from './sync-sound';

const KEY_BLOCK = 'input, textarea, [role=menu], [role=alertdialog], dialog, [role=radio], [role=slider], [role=separator], .knob';

export type FrameKey = { kind: 'playhead' | 'nudge'; delta: number };

export function frameKey(event: KeyboardEvent): FrameKey | null {
  if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.altKey) return null;
  if ((event.target as HTMLElement).closest(KEY_BLOCK)) return null;
  const dir = event.key === 'ArrowRight' ? 1 : -1;
  if (event.ctrlKey || event.metaKey) return { kind: 'nudge', delta: dir };
  return { kind: 'playhead', delta: dir * (event.shiftKey ? 10 : 1) };
}

export function fieldKey(event: KeyboardEvent): boolean {
  const field = (event.target as HTMLElement).closest<HTMLInputElement>('input[data-shortcuts]');
  if (!field) return false;
  if (event.ctrlKey || event.metaKey) return ['z', 'y'].includes(event.key.toLowerCase());
  if (event.altKey) return false;
  if (event.key === ' ' || event.code === 'Comma') return true;
  return event.code === 'Period' && field.dataset.shortcuts === 'idle' && field.selectionStart === 0 && field.selectionEnd === field.value.length && field.value !== '';
}

export const clampFrame = (frame: number, end: number) => Math.min(end, Math.max(0, frame));

export type Press = [Edit, EditOptions];

export function slipPress(id: string, frames: number, fps: Rational, duration: number | null, onLimit: () => void): Press {
  const target = (doc: EditDoc) => doc.cuts.find((cut) => cut.id === id);
  const sounds = (doc: EditDoc, cut: Cut) => syncSounds(cut, doc.audio?.clips ?? [], fps);
  const fitted = (doc: EditDoc, cut: Cut, { amount, presses }: Merged) => (presses > 1 ? slipFit(cut, amount, fps, duration, sounds(doc, cut)) : amount);
  return [
    (doc, merged) => {
      const cut = target(doc);
      const count = cut && merged.amount ? fitted(doc, cut, merged) : 0;
      return count ? slipOps(cut!, count, fps, sounds(doc, cut!)) : null;
    },
    {
      merge: `slip:${id}`, amount: frames, idle: true,
      sending: (doc, merged) => { const cut = target(doc); if (cut && merged.amount && fitted(doc, cut, merged) !== merged.amount) onLimit(); },
    },
  ];
}

const fits = (doc: EditDoc, cut: Cut, seqIn: number) => new Geometry(doc).free(seqIn, seqIn + cut.seq_out - cut.seq_in, cut.id, cut.track ?? 1);

export function nudgePress(doc: EditDoc, id: string, delta: number): Press | null {
  const cut = doc.cuts.find((c) => c.id === id);
  const item = cut ?? doc.audio.clips.find((c) => c.id === id) ?? Object.values(cuesOf(doc)).flat().find((c) => c.id === id);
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
      return clip ? [moveClip(clip, clip.seq_in + amount)] : onText(id, (cue) => timeCue(cue, cue.seq_in + amount, cue.seq_out + amount))(base);
    },
    { merge: `nudge:${id}`, amount: delta, idle: true },
  ];
}
