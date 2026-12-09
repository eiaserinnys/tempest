import { textSlot, type PrprojText, type TextCue } from '@tempest/contracts';

export type FontMetrics = { units_per_em: number; win_ascent: number; win_descent: number };
type Placement = { w: number; h: number; seq_in: number; seq_out: number; layer: number; fade_in_ms: number; fade_out_ms: number };

export const PRPROJ_SLOT_PREFIX = 'prproj_';
export const PRPROJ_CUE_PREFIX = 't_prproj_';
export const PRPROJ_AUDIO_PREFIX = 'a_prproj_';

export const LINE_SPACING = 1.2;
export const BUNDLED_FALLBACK_FONT: FontMetrics = { units_per_em: 2048, win_ascent: 1950, win_descent: 494 };
const BOTTOM_ALIGNMENT = { 0: 1, 1: 3, 2: 2 } as const;
const round = (value: number) => Math.round(value * 100) / 100;

export function titleCues(title: PrprojText, metrics: FontMetrics, at: Placement) {
  const slotName = `${PRPROJ_SLOT_PREFIX}${title.font}`;
  const slot = textSlot.parse({ font: title.font, outline: null, shadow: false, bold: 0 });
  const size = round(title.size * (metrics.win_ascent + metrics.win_descent) / metrics.units_per_em);
  const descent = title.size * metrics.win_descent / metrics.units_per_em;
  const gap = LINE_SPACING * title.size + title.leading;
  const lines = title.text.split('\n');
  const fade = at.fade_in_ms || at.fade_out_ms ? [{ name: 'fad', value: [at.fade_in_ms, at.fade_out_ms] as [number, number] }] : [];
  const overrides = [{ at: 0, tags: [{ name: 'q', value: 2 }, ...fade] }];
  const cues: Omit<TextCue, 'id' | 'rev'>[] = lines.flatMap((text, index) => {
    if (!text.trim()) return [];
    const baseline = title.pos[1] * at.h + (index - (lines.length - 1) / 2) * gap;
    return [{
      seq_in: at.seq_in, seq_out: at.seq_out, text, slot: slotName, pos: [round(title.pos[0] * at.w), round(baseline + descent)] as [number, number],
      size, color: null, alignment: BOTTOM_ALIGNMENT[title.align], layer: at.layer, ass_overrides: overrides,
    }];
  });
  return { slot_name: slotName, slot, cues };
}
