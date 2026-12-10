import { z } from 'zod';
import { cutAudio, cutLayout, fps, hexColor, motion, outputPreset, rational, slot, targetLufs, textCue, textSlot } from './doc.js';

const id = z.string().min(1);
const frame = z.number().int();
const none = z.object({});
const record = z.record(z.string(), z.unknown());
const direction = z.enum(['up', 'down']);
const textFields = textCue.omit({ id: true, rev: true, pos: true, size: true, color: true }).partial().extend({
  pos: z.tuple([z.number(), z.number()]).nullable().optional(), size: z.number().positive().nullable().optional(), color: hexColor.nullable().optional(),
});

export const docOpArgs = {
  'project.set_sequence': z.object({ w: z.number().int().positive().optional(), h: z.number().int().positive().optional(), out_fps: fps.optional(), length: z.number().int().min(0).optional() }),
  'project.set_grain': z.object({ grain: z.number().int().min(0).max(100) }),
  'project.set_rgb_matrix': z.object({ matrix: z.enum(['bt601', 'bt709']) }),
  'marker.set_beat_grid': z.object({ bpm: z.number().positive().optional(), offset_frame: frame.optional(), bars: z.number().int().positive().optional(), source: id.optional() }).refine((v) => v.bpm !== undefined || v.source !== undefined, 'bpm or source is required'),
  'marker.add': z.object({ id, frame, label: z.string().optional() }),
  'marker.remove': none,
  'cut.add': z.object({
    id, media: id, src_in_t: rational, src_out_t: rational, seq_in: frame.optional(), slot: slot.optional(), cell_id: id.optional(), speed: z.number().positive().optional(), scene: id.optional(), origin: z.string().optional(),
    track: z.number().int().min(1).optional(), layout: cutLayout.nullable().optional(), motion: motion.optional(), opacity: z.number().min(0).max(1).optional(),
    dissolve_in: z.number().int().min(0).optional(), dissolve_out: z.number().int().min(0).optional(), audio: cutAudio.nullable().optional(),
  }),
  'cut.add_from_scene': z.object({ id, scene_id: id, seq_in: frame.optional(), slot: slot.optional(), cell_id: id.optional(), handles_t: rational.optional(), audio: cutAudio.nullable().optional() }),
  'cut.slip': z.object({ delta_t: rational }),
  'cut.insert_after': z.object({ id, media: id, src_in_t: rational, src_out_t: rational, speed: z.number().positive().optional(), scene: id.optional() }),
  'cut.remove': none,
  'cut.move': z.object({ seq_in: frame.optional(), track: z.number().int().min(1).optional(), slot: slot.optional(), cell_id: id.optional() })
    .refine((v) => v.seq_in !== undefined || v.track !== undefined || v.slot !== undefined || v.cell_id !== undefined, 'seq_in, track, slot or cell_id is required')
    .refine((v) => [v.seq_in, v.slot, v.cell_id].filter((item) => item !== undefined).length <= 1, 'seq_in, slot and cell_id are exclusive'),
  'cut.trim': z.object({ src_in_t: rational.optional(), src_out_t: rational.optional(), slot: slot.optional() }),
  'cut.replace_media': z.object({ media: id, src_in_t: rational.optional(), src_out_t: rational.optional() }),
  'cut.set_layout': z.object({ layout: cutLayout.nullable() }),
  'cut.set_motion': z.object({ scale: z.number().positive().optional(), pos: z.tuple([z.number(), z.number()]).optional() }),
  'cut.set_opacity': z.object({ opacity: z.number().min(0).max(1) }),
  'cut.set_speed': z.object({ speed: z.number().positive() }),
  'cut.set_audio': z.object({ audio: cutAudio.nullable() }),
  'cut.set_dissolve': z.object({ dissolve_in: z.number().int().min(0).optional(), dissolve_out: z.number().int().min(0).optional() }),
  'cut.ripple': z.object({ from_frame: frame, delta: frame }),
  'cell.add': z.object({ id, track: z.number().int().min(1), seq_in: frame, seq_out: frame, origin: z.enum(['manual', 'beat']).optional() }),
  'cell.resize': z.object({ seq_in: frame.optional(), seq_out: frame.optional() }),
  'cell.remove': none,
  'cell.split': z.object({ parts: z.union([z.literal(2), z.literal(3), z.literal(4)]) }),
  'cell.merge': z.object({ cell_ids: z.array(id).min(2), drop_items: z.boolean().optional() }),
  'cell.fill_beat': z.object({ track: z.number().int().min(1).default(1), from_frame: frame, to_frame: frame }),
  'track.add_video': none,
  'track.move_video': z.object({ track: z.number().int().min(1), direction }),
  'track.remove_video': z.object({ track: z.number().int().min(1) }),
  'slate.add': z.object({ id, bg: z.string(), slot, text: z.record(z.string(), z.string()), preset: z.string().optional() }),
  'slate.update': z.object({ bg: z.string().optional(), slot: slot.optional(), text: z.record(z.string(), z.string()).optional(), preset: z.string().optional() }),
  'slate.remove': none,
  'text.add': textFields.extend({ id, lang: id, seq_in: frame, seq_out: frame, text: z.string() }),
  'text.update': textFields,
  'text.remove': none,
  'text.import_ass': z.object({ lang: id, cues: z.array(textCue), slots: z.record(z.string(), textSlot), replace: z.boolean(), wrap_style: z.number().int().min(0).max(3) }),
  'text.set_kerning': z.object({ kerning: z.boolean() }),
  'slot.update': z.object({ name: id, style: record }),
  'audio.set_track': z.object({ track: id, kind: z.string().optional(), level_db: z.number().optional() }),
  'audio.add_track': z.object({ track: id.optional(), kind: z.string().optional() }),
  'audio.move_track': z.object({ track: id, direction }),
  'audio.remove_track': z.object({ name: id }),
  'audio.add_clip': z.object({
    id, track: id, media: id, seq_in: frame, seq_out: frame, src_in_t: rational.optional(), atempo: z.number().positive().optional(),
    level_db: z.number().nullable().optional(), fade_in: z.number().int().min(0).optional(), fade_out: z.number().int().min(0).optional(), muted: z.boolean().optional(),
    target_lufs: targetLufs,
  }),
  'audio.update_clip': z.object({
    seq_in: frame.optional(), seq_out: frame.optional(), src_in_t: rational.optional(), fade_in: z.number().int().min(0).optional(), fade_out: z.number().int().min(0).optional(),
    level_db: z.number().nullable().optional(), media: id.optional(), track: id.optional(), target_lufs: targetLufs,
  }),
  'audio.remove_clip': none,
  'audio.set_level': z.object({ track: id.optional(), level_db: z.number() }),
  'audio.set_fade': z.object({ fade_in: z.number().int().min(0).optional(), fade_out: z.number().int().min(0).optional() }),
  'audio.mute_range': z.object({ track: id, from: frame, to: frame }),
  'audio.set_narration': z.object({ atempo: z.number().positive() }),
  'audio.set_target': z.object({ lufs: z.number().optional(), tp: z.number().optional() }),
  'output.upsert': z.object({ name: id, lang: z.string().optional(), w: z.number().int().positive().optional(), h: z.number().int().positive().optional(), preset: outputPreset.optional(), for: z.string().optional() }),
  'output.remove': none,
  'prproj.clear': z.object({ audio_ids: z.array(id).default([]) }),
} as const;

export const sceneOpArgs = {
  'scene.create': z.object({ id: id.optional(), media: id, in_t: rational, out_t: rational, label: z.string().optional(), tags: z.array(z.string()).optional() }),
  'scene.update': z.object({ in_t: rational.optional(), out_t: rational.optional(), label: z.string().nullable().optional(), tags: z.array(z.string()).optional() }),
  'scene.label': z.object({ label: z.string().nullable().optional(), tags: z.array(z.string()).optional() }),
  'scene.split': z.object({ at_t: rational }),
  'scene.merge': z.object({ other_id: id }),
  'scene.remove': none,
} as const;

export type DocOpName = keyof typeof docOpArgs;
export type SceneOpName = keyof typeof sceneOpArgs;
export type OpName = DocOpName | SceneOpName;
export type DocOpArgs<N extends DocOpName> = z.infer<(typeof docOpArgs)[N]>;
export type SceneOpArgs<N extends SceneOpName> = z.infer<(typeof sceneOpArgs)[N]>;
export const opNames = [...Object.keys(docOpArgs), ...Object.keys(sceneOpArgs)] as [OpName, ...OpName[]];
export const isSceneOp = (name: string): name is SceneOpName => name in sceneOpArgs;

export const op = z.object({ op: z.enum(opNames), target_id: id.optional(), expected_rev: z.number().int().min(0).optional(), args: record.default({}) });
export type Op = z.input<typeof op>;
export const batchRequest = z.object({ base_version: z.number().int().min(0), batch_id: id, ops: z.array(op).min(1) });
export type Conflict = { op_index: number; target_id: string; expected_rev: number | null; current_rev: number | null; current: unknown };
