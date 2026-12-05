import type { Cut, EditDoc } from '../doc/types';

export const LAYOUTS = ['full', 'square', 'wide', 'stage', 'split2', 'mirror', 'keyart'] as const;
export type LayoutName = (typeof LAYOUTS)[number];
export const LAYOUT_LABEL: Record<LayoutName, string> = { full: '채움', square: '정사각', wide: '와이드', stage: '무대', split2: '위아래', mirror: '거울', keyart: '키아트' };

type Rect = [number, number, number, number];
type Crop = { cx: number; cy: number; h: number };
type Panel = { rect: Rect; crop: Crop; flip?: boolean; media?: string | null };
export type Layout = { preset: LayoutName; bg: { kind: 'none' | 'black' | 'blur' | 'media'; media?: string }; panels: Panel[] };

const REF_W = 1080; const REF_H = 1920;
const whole: Crop = { cx: 0.5, cy: 0.5, h: 1 };
const band: Crop = { cx: 0.5, cy: 745 / 1440, h: 1180 / 1440 };

export const layoutOf = (cut: Cut) => (cut.layout as Layout | null) ?? null;
export const layoutLabel = (cut: Cut) => { const layout = layoutOf(cut); return layout ? LAYOUT_LABEL[layout.preset] : '기본'; };

export function layoutFor(preset: LayoutName, sequence: EditDoc['sequence'], cut: Cut): Layout {
  const sx = sequence.w / REF_W; const sy = sequence.h / REF_H;
  const rect = (x: number, y: number, w: number, h: number): Rect => {
    const left = Math.round(x * sx); const top = Math.round(y * sy);
    return [left, top, Math.round((x + w) * sx) - left, Math.round((y + h) * sy) - top];
  };
  switch (preset) {
    case 'full': return { preset, bg: { kind: 'black' }, panels: [{ rect: rect(0, 0, REF_W, REF_H), crop: whole }] };
    case 'square': {
      const side = Math.min(sequence.w, sequence.h);
      return { preset, bg: { kind: 'blur' }, panels: [{ rect: [Math.round((sequence.w - side) / 2), Math.round((sequence.h - side) / 2), side, side], crop: whole }] };
    }
    case 'wide': return { preset, bg: { kind: 'blur' }, panels: [{ rect: rect(0, 465, REF_W, 1040), crop: band }] };
    case 'stage': return { preset, bg: { kind: 'blur' }, panels: [{ rect: rect(90, 445, 900, 1320), crop: whole }] };
    case 'split2': return { preset, bg: { kind: 'black' }, panels: [{ rect: rect(0, 0, REF_W, 956), crop: band }, { rect: rect(0, 964, REF_W, 956), crop: band }] };
    case 'mirror': return { preset, bg: { kind: 'blur' }, panels: [{ rect: rect(0, 455, 538, 1240), crop: whole }, { rect: rect(542, 455, 538, 1240), crop: whole, flip: true }] };
    case 'keyart': return { preset, bg: { kind: 'media', media: cut.media }, panels: [{ rect: rect(0, 465, REF_W, 1040), crop: band }] };
  }
}

export function panelBoxes(cut: Cut, sequence: EditDoc['sequence']) {
  const layout = layoutOf(cut);
  if (!layout) return [{ left: 0, top: 0, width: 100, height: 100, flip: false }];
  return layout.panels.map((panel) => ({
    left: (panel.rect[0] / sequence.w) * 100, top: (panel.rect[1] / sequence.h) * 100,
    width: (panel.rect[2] / sequence.w) * 100, height: (panel.rect[3] / sequence.h) * 100, flip: Boolean(panel.flip),
  }));
}
