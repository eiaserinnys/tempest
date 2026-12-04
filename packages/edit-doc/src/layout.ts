import type { CutLayout, LayoutPresetName } from '@tempest/contracts';
import { OpError } from './context.js';

export type LayoutOptions = { wy?: number; bg_media?: string; bg_cx?: number };
type Rect = [number, number, number, number];
type Crop = CutLayout['panels'][number]['crop'];
const REF_W = 1080; const REF_H = 1920;
const whole: Crop = { cx: 0.5, cy: 0.5, h: 1 };
const band: Crop = { cx: 0.5, cy: 745 / 1440, h: 1180 / 1440 };

export function layoutPreset(preset: LayoutPresetName, sequence: { w: number; h: number }, opts: LayoutOptions = {}): CutLayout {
  const sx = sequence.w / REF_W; const sy = sequence.h / REF_H;
  const rect = (x: number, y: number, w: number, h: number): Rect => {
    const left = Math.round(x * sx); const top = Math.round(y * sy);
    return [left, top, Math.round((x + w) * sx) - left, Math.round((y + h) * sy) - top];
  };
  const top = (fallback: number) => (opts.wy === undefined ? fallback : opts.wy / sy);
  const blur: CutLayout['bg'] = opts.bg_cx === undefined ? { kind: 'blur' } : { kind: 'blur', cx: opts.bg_cx };
  switch (preset) {
    case 'full': return { preset, bg: { kind: 'black' }, panels: [{ rect: rect(0, 0, REF_W, REF_H), crop: whole }] };
    case 'square': {
      const side = Math.min(sequence.w, sequence.h);
      return { preset, bg: blur, panels: [{ rect: [Math.round((sequence.w - side) / 2), Math.round((sequence.h - side) / 2), side, side], crop: whole }] };
    }
    case 'wide': return { preset, bg: blur, panels: [{ rect: rect(0, top(465), REF_W, 1040), crop: band }] };
    case 'stage': return { preset, bg: blur, panels: [{ rect: rect(90, top(445), 900, 1320), crop: whole }] };
    case 'split2': return { preset, bg: { kind: 'black' }, panels: [{ rect: rect(0, 0, REF_W, 956), crop: band }, { rect: rect(0, 964, REF_W, 956), crop: band }] };
    case 'mirror': {
      const y = top(455);
      return { preset, bg: blur, panels: [{ rect: rect(0, y, 538, 1240), crop: whole }, { rect: rect(542, y, 538, 1240), crop: whole, flip: true }] };
    }
    case 'keyart':
      if (!opts.bg_media) throw new OpError('keyart layout needs bg_media');
      return { preset, bg: { kind: 'media', media: opts.bg_media }, panels: [{ rect: rect(0, top(465), REF_W, 1040), crop: band }] };
  }
}
