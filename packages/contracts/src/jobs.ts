import { z } from 'zod';

export const jobKinds = ['probe', 'thumbs', 'music_analyze', 'proxy', 'scene_detect', 'scene_clip', 'render', 'prproj_parse', 'font_probe', 'peaks', 'audio_proxy'] as const;
export const jobKind = z.enum(jobKinds);
export type JobKind = z.infer<typeof jobKind>;
export const jobStatus = z.enum(['queued', 'running', 'done', 'failed']);
export type JobStatus = z.infer<typeof jobStatus>;

const key = z.string().min(1);
const count = z.number().int().min(0);
const size = z.number().int().positive();
const tick = z.number().int();
const point = z.tuple([z.number(), z.number()]);
export const PRPROJ_PARSER_VERSION = 2;
export const prprojText = z.object({
  text: z.string(), font: z.string(), size: z.number().positive(), align: z.union([z.literal(0), z.literal(1), z.literal(2)]), leading: z.number(), pos: point,
});
export type PrprojText = z.infer<typeof prprojText>;
export const prprojClip = z.object({
  ref_id: z.string().nullable(), ref_kind: z.enum(['file', 'generated', 'sequence']), name: z.string(),
  start_ticks: tick, end_ticks: tick, in_ticks: tick, out_ticks: tick, speed: z.number(), disabled: z.boolean(),
  source_size: z.tuple([size, size]).optional(), motion: z.object({ scale: z.number().min(0), pos: point }).optional(), opacity: z.number().min(0).max(1).optional(),
  head_ticks: tick.optional(), tail_ticks: tick.optional(), level_db: z.number().nullable().optional(), muted: z.boolean().optional(), texts: z.array(prprojText).optional(), warnings: z.array(z.string()).optional(),
});
export const prprojTrack = z.object({ kind: z.enum(['video', 'audio']), index: z.number().int().min(1), muted: z.boolean(), clips: z.array(prprojClip) });
export const prprojSequence = z.object({ id: z.string(), name: z.string(), w: size, h: size, frame_ticks: size, length_ticks: count, tracks: z.array(prprojTrack) });
export const prprojRef = z.object({ ref_id: z.string(), ref_kind: z.enum(['file', 'generated']), name: z.string(), path: z.string().nullable() });
export const fontInfo = z.object({
  families: z.array(z.string()).min(1), full_name: z.string().nullable(), postscript_name: z.string().nullable(), units_per_em: size, win_ascent: count, win_descent: count,
});
export type FontInfo = z.infer<typeof fontInfo>;
const peakMap = z.object({ interval: z.number().positive(), peaks: z.array(z.number().min(0)) });
export const peaksResponse = z.discriminatedUnion('status', [
  peakMap.extend({ status: z.literal('ready') }),
  z.object({ status: z.literal('pending'), job: z.looseObject({ id: z.string(), status: jobStatus, progress: z.number() }) }),
  z.object({ status: z.literal('failed') }),
]);
export type PeaksResponse = z.infer<typeof peaksResponse>;
export const jobResults = {
  peaks: peakMap,
  audio_proxy: z.strictObject({ key }),
  font_probe: fontInfo,
  probe: z.object({
    duration: z.number().min(0).nullable(), width: z.number().int().nullable(), height: z.number().int().nullable(), fps_num: z.number().int().nullable(), fps_den: z.number().int().nullable(),
    vfr: z.boolean().nullable(), frames: count.nullable(), codec: z.string().nullable(), has_audio: z.boolean(), audio_codec: z.string().nullable(), sample_rate: z.number().int().nullable(), pts_key: key.nullable().optional(), has_alpha: z.boolean().optional(), audio_channels: z.number().int().nullable().optional(),
  }),
  thumbs: z.object({ prefix: key, count, interval: z.number().positive() }),
  music_analyze: z.object({ bpm: z.number().positive(), offset: z.number(), beats: z.array(z.number()), bars: z.array(z.number()), beats_per_bar: z.number().int().positive() }),
  proxy: z.object({ key, width: z.number().int().positive(), height: z.number().int().positive(), fps_num: z.number().int().positive(), fps_den: z.number().int().positive(), frames: count }),
  scene_detect: z.object({ scenes: z.array(z.object({ in_frame: count, out_frame: count }).refine((s) => s.out_frame > s.in_frame, 'out_frame must follow in_frame')) }),
  scene_clip: z.object({ key, thumb_key: key, frames: count }),
  render: z.object({
    key, duration: z.number().min(0), frames: count, w: size, h: size, fps_num: size, fps_den: size, lufs: z.number(), peak_dbtp: z.number(),
    size: count, max_rss_mb: z.number().min(0), elapsed_sec: z.number().min(0), warnings: z.array(z.string()),
  }),
  prproj_parse: z.object({ parser_version: z.number().int().optional(), ticks_per_second: size, sequences: z.array(prprojSequence), refs: z.array(prprojRef) }),
} satisfies Record<JobKind, z.ZodType>;
export type JobResult<K extends JobKind> = z.infer<(typeof jobResults)[K]>;

export const claimRequest = z.object({ worker_id: z.string().min(1), kinds: z.array(jobKind).min(1) });
export const heartbeatRequest = z.object({ worker_id: z.string().min(1), progress: z.number().min(0).max(1) });
export const putUrlRequest = z.object({ worker_id: z.string().min(1), key });
export const completeRequest = z.object({ worker_id: z.string().min(1), result: z.unknown() });
export const failRequest = z.object({ worker_id: z.string().min(1), error: z.string().max(2000) });
