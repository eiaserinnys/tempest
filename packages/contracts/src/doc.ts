import { z } from 'zod';

export const rational = z.object({ num: z.number().int(), den: z.number().int().positive() });
export type Rational = z.infer<typeof rational>;
export const fps = z.object({ num: z.number().int().positive(), den: z.number().int().positive() });
export const slot = z.object({ from_marker: z.number().int().min(0), to_marker: z.number().int().min(0) });
export type Slot = z.infer<typeof slot>;
export const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'color must be #RRGGBB');
const unit = z.number().min(0).max(1);
const point = z.tuple([z.number(), z.number()]);

export const sequence = z.object({ w: z.number().int().positive(), h: z.number().int().positive(), fps, out_fps: fps, length: z.number().int().min(0) });
export const beatGrid = z.object({ bpm: z.number().positive(), offset_frame: z.number().int(), bars: z.number().int().positive(), source: z.string().nullable() });
export const marker = z.object({ id: z.string(), rev: z.number().int(), frame: z.number().int(), label: z.string().nullable() });
export const crop = z.object({ cx: unit, cy: unit, h: z.number().positive().max(1) });
const px = z.number().int();
export const layoutPanel = z.object({
  rect: z.tuple([px, px, px.positive(), px.positive()]),
  media: z.string().min(1).nullable().optional(),
  src_in_t: rational.nullable().optional(),
  speed: z.number().positive().nullable().optional(),
  crop,
  crop_to: crop.nullable().optional(),
  flip: z.boolean().optional(),
});
export const layoutBg = z.object({ kind: z.enum(['none', 'black', 'blur', 'media']), media: z.string().min(1).optional(), src_in_t: rational.optional(), cx: unit.optional(),
  blur: z.number().positive().max(200).optional(), brightness: z.number().min(-1).max(1).optional(), saturation: z.number().min(0).max(3).optional() })
  .refine((bg) => bg.kind !== 'media' || bg.media !== undefined, 'bg.media is required when bg.kind is media');
export const layoutPresetNames = ['full', 'square', 'wide', 'stage', 'split2', 'mirror', 'keyart'] as const;
export const layoutPresetName = z.enum(layoutPresetNames);
export type LayoutPresetName = z.infer<typeof layoutPresetName>;
export const cutLayout = z.object({ preset: layoutPresetName, bg: layoutBg, panels: z.array(layoutPanel).min(1).max(4) });
export type CutLayout = z.infer<typeof cutLayout>;
export const motion = z.object({ scale: z.number().positive(), pos: point });

export const cell = z.object({
  id: z.string(), rev: z.number().int(), track: z.number().int().min(1), seq_in: z.number().int(), seq_out: z.number().int(),
  origin: z.enum(['manual', 'beat']).default('manual'),
});
export type Cell = z.infer<typeof cell>;

export const cutAudio = z.object({ level_db: z.number() });

export const cut = z.object({
  id: z.string(), rev: z.number().int(), media: z.string(), scene: z.string().nullable(),
  src_in_t: rational, src_out_t: rational, seq_in: z.number().int(), seq_out: z.number().int(), speed: z.number().positive(),
  track: z.number().int().min(1).default(1),
  origin: z.string(), slot: slot.nullable(), cell_id: z.string().nullable().default(null), layout: cutLayout.nullable().default(null),
  motion, opacity: unit,
  dissolve_in: z.number().int().min(0), dissolve_out: z.number().int().min(0),
  audio: cutAudio.nullable().default(null),
});
const anim = <T extends readonly [string, ...string[]]>(types: T) => z.object({ type: z.enum(types), dur: z.number().int().min(0) });
const assValue = z.union([z.string(), z.number(), z.tuple([z.number(), z.number()]), z.tuple([z.number(), z.number(), z.number(), z.number()])]);
const assTag = z.object({ name: z.string(), value: z.union([assValue, z.object({ start_ms: z.number(), end_ms: z.number(), tags: z.array(z.object({ name: z.string(), value: assValue })) })]) });
const assOverride = z.object({ at: z.number().int().min(0), tags: z.array(assTag) });
const assStep = z.object({ offset: z.number().int().min(0), pos: point.optional(), angle: z.number().optional(), scale_x: z.number().optional(), scale_y: z.number().optional() });
export const textSlot = z.object({
  font: z.string().min(1).default('Pretendard-Black'),
  size: z.number().positive().optional(),
  color: hexColor.default('#FFFFFF'),
  pos: point.optional(),
  anchor: z.enum(['center', 'top', 'bottom']).default('center'),
  max_width: z.number().positive().optional(),
  line_gap: z.number().default(14),
  anim_in: anim(['none', 'fade', 'pop', 'slide'] as const).default({ type: 'none', dur: 0 }),
  anim_out: anim(['none', 'fade'] as const).default({ type: 'none', dur: 0 }),
  outline: z.object({ color: hexColor, width: z.number().min(0) }).nullable().default({ color: '#000000', width: 3 }),
  shadow: z.boolean().default(true),
  glow: hexColor.nullable().default(null),
  pill: z.object({ bg: hexColor, fg: hexColor }).nullable().default(null),
  bold: z.number().optional(),
  primary_alpha: z.number().int().min(0).max(255).optional(),
  secondary_color: z.string().optional(),
  outline_alpha: z.number().int().min(0).max(255).optional(),
  back_color: hexColor.optional(),
  back_alpha: z.number().int().min(0).max(255).optional(),
  border_style: z.union([z.literal(1), z.literal(3)]).optional(),
  shadow_depth: z.number().optional(),
  alignment: z.number().int().min(1).max(9).optional(),
  margin_l: z.number().int().optional(), margin_r: z.number().int().optional(), margin_v: z.number().int().optional(),
});
export type TextSlot = z.infer<typeof textSlot>;
export const slate = z.object({ id: z.string(), rev: z.number().int(), bg: z.string(), slot, text: z.record(z.string(), z.string()), preset: z.string() });
export const textCue = z.object({
  id: z.string(), rev: z.number().int(), seq_in: z.number().int(), seq_out: z.number().int(), text: z.string(), slot: z.string().nullable(),
  pos: point.nullable().default(null), size: z.number().positive().nullable().default(null), color: hexColor.nullable().default(null),
  layer: z.number().int().optional(), angle: z.number().optional(), scale_x: z.number().optional(), scale_y: z.number().optional(),
  alignment: z.number().int().min(1).max(9).optional(),
  ass_overrides: z.array(assOverride).optional(), steps: z.array(assStep).optional(),
});
export type TextCue = z.infer<typeof textCue>;
export const targetLufs = z.number().min(-70).max(0).nullable().optional();
export const audioClip = z.object({
  id: z.string(), rev: z.number().int(), track: z.string(), media: z.string(), seq_in: z.number().int(), seq_out: z.number().int(),
  src_in_t: rational, level_db: z.number().nullable(), fade_in: z.number().int().min(0), fade_out: z.number().int().min(0), atempo: z.number().positive().default(1), muted: z.boolean().optional(),
  target_lufs: targetLufs,
});
export const outputPreset = z.enum(['final', 'review']);
export const output = z.object({ name: z.string(), rev: z.number().int(), lang: z.string(), w: z.number().int().positive(), h: z.number().int().positive(), preset: outputPreset.default('final').catch('final'), for: z.string() });

export const editDoc = z.object({
  schema: z.literal('edit/3'),
  sequence,
  markers: z.object({ beat_grid: beatGrid.nullable(), list: z.array(marker) }),
  cuts: z.array(cut),
  cells: z.array(cell).default([]),
  video_tracks: z.number().int().min(1).optional(),
  slates: z.array(slate),
  wrap_style: z.number().int().min(0).max(3).optional(),
  kerning: z.boolean().optional(),
  grain: z.number().int().min(1).max(100).optional(),
  rgb_matrix: z.literal('bt601').optional(),
  text_slots: z.record(z.string(), textSlot),
  texts: z.record(z.string(), z.array(textCue)),
  audio: z.object({
    tracks: z.record(z.string(), z.object({ kind: z.string(), level_db: z.number() })),
    clips: z.array(audioClip),
    mutes: z.array(z.object({ track: z.string(), from: z.number().int(), to: z.number().int() })),
    target: z.object({ lufs: z.number(), tp: z.number() }),
    order: z.array(z.string().min(1)).optional(),
  }),
  outputs: z.array(output),
});
export type EditDoc = z.infer<typeof editDoc>;
export type Cut = z.infer<typeof cut>;

export const projectKindName = z.string().trim().min(1).max(20);
const presetSide = z.number().int().min(128).max(7680).multipleOf(2);
export const projectKind = z.object({
  id: z.string().min(1), name: projectKindName,
  sequence: z.object({ w: presetSide, h: presetSide, fps, out_fps: fps }),
});
export type ProjectKind = z.infer<typeof projectKind>;
