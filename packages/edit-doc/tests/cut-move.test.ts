import { describe, expect, it } from 'vitest';
import type { Cut, EditDoc, Op } from '@tempest/contracts';
import { applyInverse, applyOps, OpError, type OpContext } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const effects = { layout: { preset: 'full' as const, bg: { kind: 'none' as const }, panels: [{ rect: [0, 0, 1920, 1080] as [number, number, number, number], crop: { cx: 0.5, cy: 0.5, h: 1 } }] }, motion: { scale: 1.4, pos: [0.3, 0.6] as [number, number] }, opacity: 0.7, dissolve_in: 12, dissolve_out: 18 };
const cut = (id: string, over: Partial<Cut>): Cut => ({ id, rev: 1, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(2), seq_in: 0, seq_out: 120, speed: 1, track: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...over });
const base: EditDoc = {
  schema: 'edit/3',
  sequence: { w: 1920, h: 1080, fps: t(60), length: 1200 },
  markers: { beat_grid: { bpm: 120, offset_frame: 0, bars: 4, source: null }, list: [] },
  cuts: [cut('fx', { ...effects, seq_in: 300, seq_out: 420 }), cut('slotted', { src_in_t: t(1), src_out_t: t(3), seq_in: 120, seq_out: 240, slot: { from_marker: 4, to_marker: 8 }, ...effects }), cut('short', { media: 'm_short', src_out_t: t(1), seq_in: 600, seq_out: 660 })],
  slates: [], text_slots: {}, texts: {},
  audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } },
  outputs: [],
};
const ctx: OpContext = { media: (id) => ({ duration: id === 'm_short' ? 1 : 10 }), scene: () => undefined, music: () => undefined };
const run = (op: Op) => applyOps(base, [op], ctx);
const find = (doc: EditDoc, id: string) => doc.cuts.find((c) => c.id === id)!;
const kept = (c: Cut) => ({ layout: c.layout, motion: c.motion, opacity: c.opacity, dissolve_in: c.dissolve_in, dissolve_out: c.dissolve_out });

describe('cut.move keeps the cut', () => {
  it('move-keeps: changing track and time keeps the id and the four effect fields', () => {
    const { doc } = run({ op: 'cut.move', target_id: 'fx', args: { seq_in: 900, track: 3 } });
    expect(doc.cuts.map((c) => c.id)).toEqual(base.cuts.map((c) => c.id));
    expect(find(doc, 'fx')).toMatchObject({ seq_in: 900, seq_out: 1020, track: 3, ...kept(find(base, 'fx')) });
  });
  it('move-slot: a slot fits the cut to the slot and an over-short source is rejected', () => {
    const { doc } = run({ op: 'cut.move', target_id: 'fx', args: { slot: { from_marker: 8, to_marker: 12 } } });
    const moved = find(doc, 'fx');
    expect(moved.slot).toEqual({ from_marker: 8, to_marker: 12 });
    expect(moved).toMatchObject({ seq_in: 240, seq_out: 360, ...kept(find(base, 'fx')) });
    expect(() => run({ op: 'cut.move', target_id: 'short', args: { slot: { from_marker: 8, to_marker: 12 } } })).toThrow(OpError);
  });
  it('seq_in clears the slot while keeping the effects', () => {
    const moved = find(run({ op: 'cut.move', target_id: 'slotted', args: { seq_in: 700 } }).doc, 'slotted');
    expect(moved).toMatchObject({ seq_in: 700, seq_out: 820, slot: null, ...kept(find(base, 'slotted')) });
  });
  it('rejects seq_in and slot together', () => {
    expect(() => run({ op: 'cut.move', target_id: 'fx', args: { seq_in: 10, slot: { from_marker: 8, to_marker: 12 } } })).toThrow(OpError);
  });
});

describe('cut.trim keeps the cut', () => {
  it('trim-slot: the slot stays while the source start moves and the effects stay', () => {
    const slot = { from_marker: 4, to_marker: 8 };
    const { doc } = run({ op: 'cut.trim', target_id: 'slotted', args: { slot, src_in_t: t(2) } });
    const trimmed = find(doc, 'slotted');
    expect(trimmed).toMatchObject({ slot, seq_in: 120, seq_out: 240, src_in_t: t(2), ...kept(find(base, 'slotted')) });
    expect(trimmed.src_out_t).toEqual(t(4));
  });
  it('trim-slot: a narrower slot changes the length and keeps the effects', () => {
    const { doc } = run({ op: 'cut.trim', target_id: 'slotted', args: { slot: { from_marker: 4, to_marker: 6 } } });
    expect(find(doc, 'slotted')).toMatchObject({ seq_in: 120, seq_out: 180, ...kept(find(base, 'slotted')) });
  });
});

describe('inverse round trip', () => {
  const ops: Op[] = [
    { op: 'cut.move', target_id: 'fx', args: { seq_in: 900, track: 3 } },
    { op: 'cut.move', target_id: 'fx', args: { slot: { from_marker: 8, to_marker: 12 } } },
    { op: 'cut.move', target_id: 'slotted', args: { seq_in: 700 } },
    { op: 'cut.trim', target_id: 'slotted', args: { slot: { from_marker: 4, to_marker: 6 }, src_in_t: t(2) } },
  ];
  for (const op of ops) {
    it(`restores the document after ${op.op} ${JSON.stringify(op.args)}`, () => {
      const applied = run(op);
      expect(applied.doc).not.toEqual(base);
      expect(applyInverse(applied.doc, applied.inverse)).toEqual(base);
    });
  }
});
