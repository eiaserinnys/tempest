import { z } from 'zod';

export const rational = z.object({ num: z.number().int(), den: z.number().int().positive() });
export type Rational = z.infer<typeof rational>;
export const fps = z.object({ num: z.number().int().positive(), den: z.number().int().positive() });
export const slot = z.object({ from_marker: z.number().int().min(0), to_marker: z.number().int().min(0) });
export type Slot = z.infer<typeof slot>;
const record = z.record(z.string(), z.unknown());

export const sequence = z.object({ w: z.number().int().positive(), h: z.number().int().positive(), fps, length: z.number().int().min(0) });
export const beatGrid = z.object({ bpm: z.number().positive(), offset_frame: z.number().int(), bars: z.number().int().positive(), source: z.string().nullable() });
export const marker = z.object({ id: z.string(), rev: z.number().int(), frame: z.number().int(), label: z.string().nullable() });
export const cut = z.object({
  id: z.string(), rev: z.number().int(), media: z.string(), scene: z.string().nullable(),
  src_in_t: rational, src_out_t: rational, seq_in: z.number().int(), seq_out: z.number().int(), speed: z.number().positive(),
  origin: z.string(), slot: slot.nullable(), layout: record.nullable(),
  motion: z.object({ scale: z.number(), pos: z.tuple([z.number(), z.number()]) }), opacity: z.number().min(0).max(1),
  dissolve_in: z.number().int().min(0), dissolve_out: z.number().int().min(0),
});
export const slate = z.object({ id: z.string(), rev: z.number().int(), bg: z.string(), slot, text: z.record(z.string(), z.string()), preset: z.string() });
export const textCue = z.object({ id: z.string(), rev: z.number().int(), seq_in: z.number().int(), seq_out: z.number().int(), text: z.string(), slot: z.string().nullable() });
export const audioClip = z.object({
  id: z.string(), rev: z.number().int(), track: z.string(), media: z.string(), seq_in: z.number().int(), seq_out: z.number().int(),
  src_in_t: rational, level_db: z.number().nullable(), fade_in: z.number().int().min(0), fade_out: z.number().int().min(0), atempo: z.number().positive(),
});
export const output = z.object({ name: z.string(), rev: z.number().int(), lang: z.string(), w: z.number().int().positive(), h: z.number().int().positive(), preset: z.string(), for: z.string() });

export const editDoc = z.object({
  schema: z.literal('edit/3'),
  sequence,
  markers: z.object({ beat_grid: beatGrid.nullable(), list: z.array(marker) }),
  cuts: z.array(cut),
  slates: z.array(slate),
  text_slots: z.record(z.string(), record),
  texts: z.record(z.string(), z.array(textCue)),
  audio: z.object({
    tracks: z.record(z.string(), z.object({ kind: z.string(), level_db: z.number() })),
    clips: z.array(audioClip),
    mutes: z.array(z.object({ track: z.string(), from: z.number().int(), to: z.number().int() })),
    target: z.object({ lufs: z.number(), tp: z.number() }),
  }),
  outputs: z.array(output),
});
export type EditDoc = z.infer<typeof editDoc>;
export type Cut = z.infer<typeof cut>;

export const projectKind = z.enum(['trailer', 'promo_fhd', 'eb_shorts', 'ssy_shorts']);
export type ProjectKind = z.infer<typeof projectKind>;
export const sequencePresets: Record<ProjectKind, z.infer<typeof sequence>> = {
  trailer: { w: 2560, h: 1440, fps: { num: 60000, den: 1001 }, length: 0 },
  promo_fhd: { w: 1920, h: 1080, fps: { num: 60000, den: 1001 }, length: 0 },
  eb_shorts: { w: 1080, h: 1920, fps: { num: 60000, den: 1001 }, length: 0 },
  ssy_shorts: { w: 1080, h: 1920, fps: { num: 25, den: 1 }, length: 0 },
};
