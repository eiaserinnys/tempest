import type { EditOptions } from '../doc/editor-store';
import type { Merged } from '../doc/pending';
import type { Edit, EditDoc, Rational } from '../doc/types';
import { elementOf, slipperOf, type Slipper } from './element-kinds';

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
  const target = (doc: EditDoc) => slipperOf(doc, id, fps, duration);
  const fitted = (slipper: Slipper, { amount, presses }: Merged) => (presses > 1 || slipper.eager ? slipper.fit(amount) : amount);
  return [
    (doc, merged) => {
      const slipper = target(doc);
      const count = slipper && merged.amount ? fitted(slipper, merged) : 0;
      return count ? slipper!.ops(count) : null;
    },
    {
      merge: `slip:${id}`, amount: frames, idle: true,
      sending: (doc, merged) => { const slipper = target(doc); if (slipper && merged.amount && fitted(slipper, merged) !== merged.amount) onLimit(); },
    },
  ];
}

export const nudgePress = (doc: EditDoc, id: string, delta: number): Press | null => elementOf(doc, id)?.nudge(delta) ?? null;
