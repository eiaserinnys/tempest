import type { Cut, CutLayout } from '@tempest/contracts';

export type Size = { w: number; h: number };
type Crop = CutLayout['panels'][number]['crop'];
type Rect = CutLayout['panels'][number]['rect'];
export type Placement = { scale: number; horiz: number; vert: number };

const hasSize = (size: { width: number | null; height: number | null }): size is { width: number; height: number } => size.width !== null && size.height !== null && size.width > 0 && size.height > 0;
export const sizeOf = (source: { width: number | null; height: number | null }): Size | null => (hasSize(source) ? { w: source.width, h: source.height } : null);

export function plainPlacement(sequence: Size, source: Size | null, motion: Cut['motion']): Placement {
  const fit = source ? Math.min((sequence.w * motion.scale) / source.w, (sequence.h * motion.scale) / source.h) : motion.scale;
  return { scale: fit * 100, horiz: motion.pos[0] - 0.5, vert: motion.pos[1] - 0.5 };
}

export function cropBox(crop: Crop, source: Size, rect: Rect) {
  const aspect = rect[2] / rect[3];
  let height = crop.h * source.h; let width = height * aspect;
  if (width > source.w) { width = source.w; height = source.w / aspect; }
  if (height > source.h) { width = source.h * aspect; height = source.h; }
  const x = Math.min(Math.max(0, crop.cx * source.w - width / 2), source.w - width);
  const y = Math.min(Math.max(0, crop.cy * source.h - height / 2), source.h - height);
  return { x, y, width, height };
}

export function panelPlacement(sequence: Size, source: Size, panel: CutLayout['panels'][number]) {
  const box = cropBox(panel.crop, source, panel.rect);
  const scale = panel.rect[2] / box.width;
  const target = { x: panel.rect[0] + panel.rect[2] / 2, y: panel.rect[1] + panel.rect[3] / 2 };
  const centre = { x: target.x - scale * (box.x + box.width / 2 - source.w / 2), y: target.y - scale * (box.y + box.height / 2 - source.h / 2) };
  return {
    placement: { scale: scale * 100, horiz: centre.x / sequence.w - 0.5, vert: centre.y / sequence.h - 0.5 },
    crop: { left: (box.x / source.w) * 100, right: ((source.w - box.x - box.width) / source.w) * 100, top: (box.y / source.h) * 100, bottom: ((source.h - box.y - box.height) / source.h) * 100 },
  };
}
