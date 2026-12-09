import { describe, expect, it } from 'vitest';
import type { EditDoc, Op } from '@tempest/contracts';
import { applyInverse, applyOps, OpError, type OpContext } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const base: EditDoc = {
  schema: 'edit/3',
  sequence: { w: 1920, h: 1080, fps: t(60), out_fps: t(60), length: 600 },
  markers: { beat_grid: { bpm: 120, offset_frame: 0, bars: 4, source: null }, list: [{ id: 'm1', rev: 1, frame: 10, label: 'a' }] },
  cuts: [
    { id: 'c1', rev: 1, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(2), seq_in: 0, seq_out: 120, speed: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 },
    { id: 'c2', rev: 3, media: 'm1', scene: null, src_in_t: t(4), src_out_t: t(6), seq_in: 120, seq_out: 240, speed: 1, origin: 'new', slot: { from_marker: 4, to_marker: 8 }, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 },
  ],
  slates: [{ id: 'sl1', rev: 1, bg: 'black', slot: { from_marker: 8, to_marker: 9 }, text: { EN: 'TEMPEST' }, preset: 'slate' }],
  text_slots: { slate: { font: 'A', size: 242 } },
  texts: { EN: [{ id: 'x1', rev: 1, seq_in: 0, seq_out: 60, text: 'A', slot: null }], KO: [] },
  audio: { tracks: { A1: { kind: 'music', level_db: -18 } }, clips: [{ id: 'a1', rev: 1, track: 'A1', media: 'm_music', seq_in: 0, seq_out: 600, src_in_t: t(0), level_db: null, fade_in: 0, fade_out: 0, atempo: 1 }], mutes: [], target: { lufs: -14, tp: -1.5 } },
  outputs: [{ name: 'o1', rev: 1, lang: 'KO', w: 1280, h: 720, preset: 'x264_crf20_6M', for: 'card' }],
};
const ctx: OpContext = {
  media: (id) => (['m1', 'm2', 'm_music'].includes(id) ? { duration: 10 } : undefined),
  scene: (id) => (id === 's1' ? { media: 'm1', in_t: t(3), out_t: t(5) } : undefined),
  music: (id) => (id === 'm_music' ? { bpm: 100, offset: 0.5 } : undefined),
};
const every: Op[] = [
  { op: 'project.set_sequence', args: { length: 900 } },
  { op: 'marker.set_beat_grid', args: { source: 'm_music' } },
  { op: 'marker.add', args: { id: 'm2', frame: 30 } },
  { op: 'marker.remove', target_id: 'm1', args: {} },
  { op: 'cut.add', args: { id: 'c9', media: 'm1', src_in_t: t(0), src_out_t: t(1), seq_in: 300 } },
  { op: 'cut.add_from_scene', args: { id: 'c8', scene_id: 's1', seq_in: 400 } },
  { op: 'cut.slip', target_id: 'c1', args: { delta_t: t(1, 2) } },
  { op: 'cut.insert_after', target_id: 'c1', args: { id: 'c7', media: 'm1', src_in_t: t(0), src_out_t: t(1, 2) } },
  { op: 'cut.remove', target_id: 'c2', args: {} },
  { op: 'cut.move', target_id: 'c2', args: { seq_in: 500 } },
  { op: 'cut.trim', target_id: 'c1', args: { src_out_t: t(3, 2) } },
  { op: 'cut.replace_media', target_id: 'c1', args: { media: 'm2' } },
  { op: 'cut.set_layout', target_id: 'c1', args: { layout: { preset: 'full', bg: { kind: 'none' }, panels: [{ rect: [0, 0, 1920, 1080], crop: { cx: 0.5, cy: 0.5, h: 1 } }] } } },
  { op: 'cut.set_motion', target_id: 'c1', args: { scale: 1.2 } },
  { op: 'cut.set_opacity', target_id: 'c1', args: { opacity: 0.5 } },
  { op: 'cut.set_speed', target_id: 'c1', args: { speed: 2 } },
  { op: 'cut.set_dissolve', target_id: 'c1', args: { dissolve_in: 6 } },
  { op: 'cut.ripple', args: { from_frame: 100, delta: 10 } },
  { op: 'slate.add', args: { id: 'sl2', bg: 'black', slot: { from_marker: 2, to_marker: 3 }, text: { EN: 'X' } } },
  { op: 'slate.update', target_id: 'sl1', args: { bg: 'keyart' } },
  { op: 'slate.remove', target_id: 'sl1', args: {} },
  { op: 'text.add', args: { id: 'x2', lang: 'KO', seq_in: 0, seq_out: 60, text: '안녕' } },
  { op: 'text.add', args: { id: 'x3', lang: 'JA', seq_in: 0, seq_out: 60, text: 'こんにちは' } },
  { op: 'text.update', target_id: 'x1', args: { text: 'B' } },
  { op: 'text.remove', target_id: 'x1', args: {} },
  { op: 'slot.update', args: { name: 'slate', style: { size: 200 } } },
  { op: 'audio.set_track', args: { track: 'A2', kind: 'sfx', level_db: -6 } },
  { op: 'audio.add_clip', args: { id: 'a2', track: 'A1', media: 'm_music', seq_in: 0, seq_out: 100 } },
  { op: 'audio.set_level', args: { track: 'A1', level_db: -10 } },
  { op: 'audio.set_fade', target_id: 'a1', args: { fade_in: 12 } },
  { op: 'audio.mute_range', args: { track: 'A1', from: 10, to: 20 } },
  { op: 'audio.set_narration', target_id: 'a1', args: { atempo: 1.1 } },
  { op: 'audio.update_clip', target_id: 'a1', args: { level_db: -7 } },
  { op: 'audio.remove_clip', target_id: 'a1', args: {} },
  { op: 'audio.set_target', args: { lufs: -16 } },
  { op: 'output.upsert', args: { name: 'new', lang: 'KO', w: 1280, h: 720, preset: 'review' } },
  { op: 'output.remove', target_id: 'o1', args: {} },
  { op: 'project.set_grain', args: { grain: 3 } },
  { op: 'project.set_rgb_matrix', args: { matrix: 'bt601' } },
];

describe('op application and inverse', () => {
  it('restores the original document after applying the inverse of every op kind', () => {
    for (const op of every) {
      const applied = applyOps(base, [op], ctx);
      expect([op.op, applied.doc]).not.toEqual([op.op, base]);
      expect([op.op, applyInverse(applied.doc, applied.inverse)]).toEqual([op.op, base]);
    }
  });
  it('restores a whole multi-op batch in one inverse', () => {
    const applied = applyOps(base, every.filter((op) => op.op !== 'cut.move' && op.target_id !== 'sl1' && op.target_id !== 'x1'), ctx);
    expect(applyInverse(applied.doc, applied.inverse)).toEqual(base);
  });
});

describe('imported sound', () => {
  it('keeps the level, fades and mute given to a new audio clip', () => {
    const { doc } = applyOps(base, [{ op: 'audio.add_clip', args: { id: 'a2', track: 'A1', media: 'm_music', seq_in: 0, seq_out: 100, level_db: -8.39, fade_in: 6, fade_out: 12, muted: true } }], ctx);
    expect(doc.audio.clips[1]).toMatchObject({ id: 'a2', level_db: -8.39, fade_in: 6, fade_out: 12, muted: true });
  });
});

describe('slip, grid slot and speed', () => {
  it('slips source times while keeping the timeline position', () => {
    const { doc } = applyOps(base, [{ op: 'cut.slip', target_id: 'c2', args: { delta_t: t(3) } }], ctx);
    expect(doc.cuts[1]).toMatchObject({ seq_in: 120, seq_out: 240, slot: { from_marker: 4, to_marker: 8 } });
    expect(Number(doc.cuts[1].src_in_t.num) / doc.cuts[1].src_in_t.den).toBe(7);
    expect(Number(doc.cuts[1].src_out_t.num) / doc.cuts[1].src_out_t.den).toBe(9);
  });
  it('rejects a slip past either end of the source', () => {
    expect(() => applyOps(base, [{ op: 'cut.slip', target_id: 'c2', args: { delta_t: t(5) } }], ctx)).toThrow(OpError);
    expect(() => applyOps(base, [{ op: 'cut.slip', target_id: 'c1', args: { delta_t: t(-1, 2) } }], ctx)).toThrow(OpError);
  });
  it('computes seq_out for speed 2.0', () => {
    expect(applyOps(base, [{ op: 'cut.set_speed', target_id: 'c1', args: { speed: 2 } }], ctx).doc.cuts[0]).toMatchObject({ seq_in: 0, seq_out: 60, speed: 2 });
    const added = applyOps(base, [{ op: 'cut.add', args: { id: 'c5', media: 'm1', src_in_t: t(1001, 1000), src_out_t: t(4001, 1000), seq_in: 600, speed: 2 } }], ctx);
    expect(added.doc.cuts.find((cut) => cut.id === 'c5')).toMatchObject({ seq_in: 600, seq_out: 690 });
  });
});
