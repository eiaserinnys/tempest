import { z } from 'zod';
import { outputPreset } from './doc.js';

export const PRESET_MAX_KBPS: Record<z.infer<typeof outputPreset>, number> = { final: 18000, review: 6000 };

export const renderSettings = z.object({
  short_side: z.number().int().min(240).max(4320).multipleOf(2).optional(),
  fps: z.object({ num: z.number().int().min(1).max(240000), den: z.number().int().min(1).max(1001) }).refine(({ num, den }) => num <= den * 120, 'fps must be 120 or less').optional(),
  max_bitrate_kbps: z.number().int().min(1000).max(100000).optional(),
});
export type RenderSettings = z.infer<typeof renderSettings>;

export function scaledSize(w: number, h: number, shortSide?: number) {
  const side = Math.min(w, h);
  if (!shortSide || shortSide === side) return { w, h };
  const long = 2 * Math.round((Math.max(w, h) * shortSide) / side / 2);
  return w >= h ? { w: long, h: shortSide } : { w: shortSide, h: long };
}
