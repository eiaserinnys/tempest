import { describe, expect, it } from 'vitest';
import type { Cut, EditDoc } from '@tempest/contracts';
import { applyOps, convertRate, editRateFor, framesToTime, type OpContext } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const F30 = t(30000, 1001); const F60 = t(60000, 1001);
const ctx: OpContext = { media: () => ({ duration: 60 }), scene: () => undefined, music: () => undefined };

function cut(id: string, seqIn: number, seqOut: number, extra: Partial<Cut> = {}): Cut {
  return {
    id, rev: 1, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(10), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'new', slot: null, layout: null,
    motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...extra,
  };
}

function docAt(fps: { num: number; den: number }, extra: Partial<EditDoc> = {}): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps, out_fps: fps, length: 100 },
    markers: { beat_grid: { bpm: 120, offset_frame: 10, bars: 4, source: null }, list: [{ id: 'mk', rev: 1, frame: 33, label: null }] },
    cuts: [cut('c1', 5, 25, { dissolve_in: 3, dissolve_out: 4 })], cells: [], slates: [],
    text_slots: { cap: { font: 'A', color: '#FFFFFF', anchor: 'center', line_gap: 14, anim_in: { type: 'fade', dur: 6 }, anim_out: { type: 'fade', dur: 7 }, outline: null, shadow: true, glow: null, pill: null } },
    texts: { KO: [{ id: 'x1', rev: 1, seq_in: 8, seq_out: 40, text: 'A', slot: 'cap', pos: null, size: null, color: null, steps: [{ offset: 4, pos: [1, 2] }] }] },
    audio: {
      tracks: { A1: { kind: 'music', level_db: 0 } },
      clips: [{ id: 'a1', rev: 1, track: 'A1', media: 'mm', seq_in: 2, seq_out: 90, src_in_t: t(0), level_db: null, fade_in: 5, fade_out: 6, atempo: 1 }],
      mutes: [{ track: 'A1', from: 10, to: 20 }], target: { lufs: -14, tp: -1.5 },
    },
    outputs: [], ...extra,
  };
}

describe('convertRate', () => {
  it('convert-2x: moves the twelve frame fields by 2 and leaves seconds and beats alone', () => {
    const before = docAt(t(25));
    const after = convertRate(before, t(50));
    expect(after.sequence).toEqual({ w: 1920, h: 1080, fps: t(50), out_fps: t(25), length: 200 });
    expect(after.markers.beat_grid!.offset_frame).toBe(20); expect(after.markers.list[0].frame).toBe(66);
    expect(after.cuts[0]).toMatchObject({ seq_in: 10, seq_out: 50, dissolve_in: 6, dissolve_out: 8, src_in_t: t(0), src_out_t: t(10) });
    expect(after.texts.KO[0]).toMatchObject({ seq_in: 16, seq_out: 80, steps: [{ offset: 8 }] });
    expect(after.text_slots.cap).toMatchObject({ anim_in: { dur: 12 }, anim_out: { dur: 14 } });
    expect(after.audio.clips[0]).toMatchObject({ seq_in: 4, seq_out: 180, fade_in: 10, fade_out: 12 });
    expect(after.audio.mutes[0]).toEqual({ track: 'A1', from: 20, to: 40 });
    expect(before.sequence.fps).toEqual(t(25));
  });

  it('convert-50-60: rounds both ends, keeps touching cuts touching, keeps length at least 1, and round trips upward', () => {
    const doc = docAt(t(50), { cuts: [cut('a', 0, 3), cut('b', 3, 7), cut('c', 10, 11)] });
    const up = convertRate(doc, t(60));
    expect(up.cuts.map((c) => [c.seq_in, c.seq_out])).toEqual([[0, 4], [4, 8], [12, 13]]);
    expect(up.cuts[1].seq_in).toBe(up.cuts[0].seq_out);
    expect(convertRate(up, t(50)).cuts.map((c) => [c.seq_in, c.seq_out])).toEqual([[0, 3], [3, 7], [10, 11]]);
    const tiny = convertRate(docAt(t(60), { cuts: [cut('a', 10, 11)] }), t(50));
    expect(tiny.cuts[0].seq_out - tiny.cuts[0].seq_in).toBeGreaterThanOrEqual(1);
  });

  it('convert-grid: slotted cuts, slates and neighbours share the new fps grid frame', () => {
    const slotted = cut('s', 300, 324, { slot: { from_marker: 20, to_marker: 24 }, src_in_t: t(0), src_out_t: framesToTime(24, F30) });
    const before = docAt(F30, {
      sequence: { w: 1920, h: 1080, fps: F30, out_fps: F30, length: 0 },
      markers: { beat_grid: { bpm: 120, offset_frame: 0, bars: 4, source: null }, list: [] },
      cuts: [cut('front', 200, 300), slotted],
      slates: [{ id: 'sl', rev: 1, bg: 'black', slot: { from_marker: 20, to_marker: 24 }, text: {}, preset: 'slate' }],
      texts: { KO: [] }, text_slots: {}, audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } },
    });
    const after = convertRate(before, F60);
    const start = Math.round(((20 * 60) / 120) * (60000 / 1001));
    expect(start).toBe(599);
    const byId = Object.fromEntries(after.cuts.map((c) => [c.id, c]));
    expect(byId.s.seq_in).toBe(599); expect(byId.s.seq_out).toBe(Math.round(((24 * 60) / 120) * (60000 / 1001)));
    expect(byId.front.seq_out).toBe(599); expect(byId.front.seq_in).toBe(400);
    expect(byId.front.src_out_t).toEqual({ num: 598999, den: 60000 });
  });

  it('editRateFor doubles below 50 and keeps 50 and above', () => {
    expect(editRateFor(t(25))).toEqual(t(50)); expect(editRateFor(t(30000, 1001))).toEqual(t(60000, 1001));
    expect(editRateFor(t(50))).toEqual(t(50)); expect(editRateFor(t(60000, 1001))).toEqual(t(60000, 1001));
  });

  it('project.set_sequence takes out_fps and no longer changes the edit fps', () => {
    const doc = docAt(t(50), { sequence: { w: 1920, h: 1080, fps: t(50), out_fps: t(25), length: 0 } });
    const applied = applyOps(doc, [{ op: 'project.set_sequence', args: { fps: t(24), out_fps: t(24) } }], ctx);
    expect(applied.doc.sequence.fps).toEqual(t(50)); expect(applied.doc.sequence.out_fps).toEqual(t(24));
  });
});
