import { describe, expect, it } from 'vitest';
import type { Cell, Cut, EditDoc, Op } from '@tempest/contracts';
import { applyInverse, applyOps, clampCellResize, convertRate, createCellBounds, OpError, occupiedSpans, type OpContext } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const ctx: OpContext = {
  media: (id) => ({ duration: id === 'm_short' ? 1 : 10 }),
  scene: (id) => (id === 's1' ? { media: 'm1', in_t: t(1), out_t: t(5) } : undefined),
  music: () => undefined,
};
const cut = (id: string, seqIn: number, seqOut: number, over: Partial<Cut> = {}): Cut => ({
  id, rev: 1, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t((seqOut - seqIn) / 60), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'new', slot: null, cell_id: null,
  layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...over,
});
const cell = (id: string, seqIn: number, seqOut: number, over: Partial<Cell> = {}): Cell => ({ id, rev: 1, track: 1, seq_in: seqIn, seq_out: seqOut, origin: 'manual', ...over });
const docWith = (cuts: Cut[], cells: Cell[] = [], grid: EditDoc['markers']['beat_grid'] = { bpm: 120, offset_frame: 0, bars: 4, source: null }): EditDoc => ({
  schema: 'edit/3',
  sequence: { w: 1920, h: 1080, fps: t(60), out_fps: t(60), length: 1200 },
  markers: { beat_grid: grid, list: [] },
  cuts, cells, slates: [], text_slots: {}, texts: {},
  audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } },
  outputs: [],
});
const run = (doc: EditDoc, ...ops: Op[]) => applyOps(doc, ops, ctx);
const spans = (cells: Cell[]) => cells.map((item) => [item.seq_in, item.seq_out]);
const byStart = (cells: Cell[]) => [...cells].sort((a, b) => a.seq_in - b.seq_in);

describe('cell-create-clamp', () => {
  const doc = docWith([cut('a', 0, 60), cut('b', 200, 260)]);
  it('makes a one second cell at the click', () => {
    expect(createCellBounds(doc, 1, 70)).toEqual({ seq_in: 70, seq_out: 130 });
  });
  it('pulls the start left to keep one second when the right gap is short', () => {
    expect(createCellBounds(doc, 1, 190)).toEqual({ seq_in: 140, seq_out: 200 });
  });
  it('fills the whole gap when the gap is under one second', () => {
    const narrow = docWith([cut('a', 0, 60), cut('b', 100, 160)]);
    expect(createCellBounds(narrow, 1, 80)).toEqual({ seq_in: 60, seq_out: 100 });
  });
  it('returns null on a clip and treats other cells as walls', () => {
    expect(createCellBounds(doc, 1, 30)).toBeNull();
    const withCell = docWith([cut('a', 0, 60)], [cell('c', 100, 400)]);
    expect(createCellBounds(withCell, 1, 200)).toBeNull();
    expect(createCellBounds(withCell, 1, 70)).toEqual({ seq_in: 60, seq_out: 100 });
  });
  it('uses the free track and the open end after the last item', () => {
    expect(createCellBounds(doc, 2, 10)).toEqual({ seq_in: 10, seq_out: 70 });
    expect(createCellBounds(doc, 1, 300)).toEqual({ seq_in: 300, seq_out: 360 });
    expect(createCellBounds(doc, 1, 300, 30)).toEqual({ seq_in: 300, seq_out: 330 });
  });
  it('lists occupied spans sorted and skips excluded ones', () => {
    const mixed = docWith([cut('b', 200, 260), cut('a', 0, 60)], [cell('c', 100, 150)]);
    expect(occupiedSpans(mixed, 1).map((item) => [item.start, item.end])).toEqual([[0, 60], [100, 150], [200, 260]]);
    expect(occupiedSpans(mixed, 1, { cellIds: new Set(['c']), cutIds: new Set(['a']) }).map((item) => item.start)).toEqual([200]);
  });
});

describe('cell-resize-wall', () => {
  const doc = docWith([cut('x', 0, 100), cut('y', 260, 300)], [cell('c', 100, 200), cell('d', 200, 250)]);
  it('rejects a resize that overlaps a neighbour cut or cell', () => {
    expect(() => run(doc, { op: 'cell.resize', target_id: 'c', args: { seq_in: 90 } })).toThrow(OpError);
    expect(() => run(doc, { op: 'cell.resize', target_id: 'c', args: { seq_out: 210 } })).toThrow(OpError);
    expect(() => run(doc, { op: 'cell.resize', target_id: 'c', args: { seq_in: 200, seq_out: 200 } })).toThrow(OpError);
  });
  it('accepts a shrink', () => {
    expect(run(doc, { op: 'cell.resize', target_id: 'c', args: { seq_out: 150 } }).doc.cells.find((item) => item.id === 'c')).toMatchObject({ seq_in: 100, seq_out: 150 });
  });
  it('stops exactly at the neighbour boundary', () => {
    expect(clampCellResize(doc, 'c', 'in', 50)).toBe(100);
    expect(clampCellResize(doc, 'c', 'out', 400)).toBe(200);
    expect(clampCellResize(doc, 'd', 'out', 400)).toBe(260);
    expect(clampCellResize(doc, 'c', 'in', 150)).toBe(150);
    expect(clampCellResize(doc, 'c', 'out', 100)).toBe(101);
  });
});

describe('cell-resize-bound-cut', () => {
  const doc = docWith([cut('k', 60, 180, { cell_id: 'c' })], [cell('c', 60, 180)]);
  it('grows and shrinks the bound cut with the cell', () => {
    const grown = run(doc, { op: 'cell.resize', target_id: 'c', args: { seq_out: 240 } }).doc;
    expect(grown.cells[0]).toMatchObject({ seq_in: 60, seq_out: 240 });
    expect(grown.cuts[0]).toMatchObject({ seq_in: 60, seq_out: 240, src_in_t: t(0), src_out_t: t(3), cell_id: 'c' });
    const shrunk = run(doc, { op: 'cell.resize', target_id: 'c', args: { seq_out: 120 } }).doc;
    expect(shrunk.cuts[0]).toMatchObject({ seq_in: 60, seq_out: 120, src_out_t: t(1) });
  });
  it('rejects growth beyond the source length', () => {
    expect(() => run(doc, { op: 'cell.resize', target_id: 'c', args: { seq_out: 60 + 11 * 60 } })).toThrow(OpError);
  });
});

describe('cell-split-3', () => {
  it('splits into three cells whose lengths add up to the original', () => {
    const { doc } = run(docWith([], [cell('c', 0, 100)]), { op: 'cell.split', target_id: 'c', args: { parts: 3 } });
    const parts = byStart(doc.cells);
    expect(spans(parts)).toEqual([[0, 33], [33, 67], [67, 100]]);
    expect(parts[0].id).toBe('c');
    expect(new Set(doc.cells.map((item) => item.id)).size).toBe(3);
  });
  it('shrinks the bound cut into the first part and lets the empty parts take new scenes', () => {
    const start = docWith([cut('k', 60, 240, { cell_id: 'c' })], [cell('c', 60, 240)]);
    const split = run(start, { op: 'cell.split', target_id: 'c', args: { parts: 3 } }).doc;
    const parts = byStart(split.cells);
    expect(spans(parts)).toEqual([[60, 120], [120, 180], [180, 240]]);
    expect(split.cuts[0]).toMatchObject({ seq_in: 60, seq_out: 120, src_out_t: t(1), cell_id: 'c' });
    const filled = run(split, { op: 'cut.add_from_scene', args: { id: 'n', scene_id: 's1', cell_id: parts[1].id } }).doc;
    expect(filled.cuts.find((item) => item.id === 'n')).toMatchObject({ seq_in: 120, seq_out: 180, src_in_t: t(1), src_out_t: t(2), cell_id: parts[1].id, slot: null });
    expect(() => run(filled, { op: 'cut.add_from_scene', args: { id: 'm', scene_id: 's1', cell_id: parts[1].id } })).toThrow(OpError);
  });
  it('rejects a split that would leave an empty part', () => {
    expect(() => run(docWith([], [cell('c', 0, 2)]), { op: 'cell.split', target_id: 'c', args: { parts: 3 } })).toThrow(OpError);
  });
});

describe('cell-merge-drop', () => {
  const doc = docWith([cut('ka', 0, 60, { cell_id: 'a' }), cut('kb', 60, 120, { cell_id: 'b' })], [cell('a', 0, 60), cell('b', 60, 120), cell('e', 120, 180)]);
  it('rejects two bound cuts without drop_items', () => {
    expect(() => run(doc, { op: 'cell.merge', args: { cell_ids: ['a', 'b'] } })).toThrow(OpError);
  });
  it('keeps the first cut over the whole merged cell and drops the rest', () => {
    const merged = run(doc, { op: 'cell.merge', args: { cell_ids: ['b', 'a'], drop_items: true } }).doc;
    expect(spans(merged.cells.filter((item) => item.id !== 'e'))).toEqual([[0, 120]]);
    expect(merged.cuts.map((item) => item.id)).toEqual(['ka']);
    expect(merged.cuts[0]).toMatchObject({ seq_in: 0, seq_out: 120, src_out_t: t(2), cell_id: merged.cells[0].id });
  });
  it('merges one cut with an empty cell without drop_items', () => {
    const merged = run(doc, { op: 'cell.merge', args: { cell_ids: ['b', 'e'] } }).doc;
    expect(merged.cuts.find((item) => item.id === 'kb')).toMatchObject({ seq_in: 60, seq_out: 180 });
  });
});

describe('cell-merge-blocked', () => {
  it('rejects a free cut inside the merged range and non consecutive cells', () => {
    const free = docWith([cut('f', 100, 140)], [cell('a', 0, 60), cell('b', 60, 120)]);
    expect(() => run(free, { op: 'cell.merge', args: { cell_ids: ['a', 'b'] } })).toThrow(OpError);
    const gap = docWith([], [cell('a', 0, 60), cell('b', 80, 120)]);
    expect(() => run(gap, { op: 'cell.merge', args: { cell_ids: ['a', 'b'] } })).toThrow(OpError);
  });
  it('rejects a drop that would stretch past the source', () => {
    const short = docWith([cut('s', 0, 60, { media: 'm_short', cell_id: 'a' })], [cell('a', 0, 60), cell('b', 60, 180)]);
    expect(() => run(short, { op: 'cell.merge', args: { cell_ids: ['a', 'b'] } })).toThrow(OpError);
  });
});

describe('beat-fill-gaps', () => {
  const doc = docWith([cut('c1', 50, 91), cut('c2', 150, 191), cut('c3', 250, 291), cut('c4', 350, 391)]);
  it('fills every remaining gap of every bar without touching the cuts', () => {
    const { doc: after } = run(doc, { op: 'cell.fill_beat', args: { track: 1, from_frame: 0, to_frame: 480 } });
    expect(after.cuts).toEqual(doc.cuts);
    const made = byStart(after.cells);
    expect(spans(made)).toEqual([[0, 50], [91, 120], [120, 150], [191, 240], [240, 250], [291, 350], [391, 480]]);
    expect(made.every((item) => item.origin === 'beat' && item.track === 1)).toBe(true);
    expect(made.reduce((sum, item) => sum + item.seq_out - item.seq_in, 0)).toBe(480 - 4 * 41);
  });
  it('needs a beat grid', () => {
    expect(() => run(docWith([], [], null), { op: 'cell.fill_beat', args: { track: 1, from_frame: 0, to_frame: 480 } })).toThrow(OpError);
  });
});

describe('beat-refill-keeps-manual', () => {
  it('replaces only empty beat cells after the tempo changes', () => {
    const start = docWith([cut('k', 0, 60, { cell_id: 'ck' })], [cell('ck', 0, 60, { origin: 'beat' }), cell('m', 100, 130)]);
    const fill = { op: 'cell.fill_beat', args: { track: 1, from_frame: 0, to_frame: 480 } } as const;
    const first = run(start, fill).doc;
    expect(spans(byStart(first.cells).filter((item) => item.origin === 'beat' && item.id !== 'ck'))).toEqual([[60, 100], [130, 240], [240, 360], [360, 480]]);
    const slower = run(first, { op: 'marker.set_beat_grid', args: { bpm: 60 } }).doc;
    const again = run(slower, fill).doc;
    expect(again.cells.find((item) => item.id === 'm')).toEqual(first.cells.find((item) => item.id === 'm'));
    expect(again.cells.find((item) => item.id === 'ck')).toMatchObject({ seq_in: 0, seq_out: 60, origin: 'beat' });
    expect(spans(byStart(again.cells).filter((item) => item.origin === 'beat' && item.id !== 'ck'))).toEqual([[60, 100], [130, 240], [240, 480]]);
  });
});

describe('rescale-cells', () => {
  const build = (fps: { num: number; den: number }) => ({ ...docWith([cut('c', 7, 23)], [cell('a', 7, 23), cell('b', 23, 41)]), sequence: { w: 1920, h: 1080, fps, out_fps: fps, length: 100 } });
  for (const [from, to] of [[t(30000, 1001), t(60000, 1001)], [t(50), t(60)]]) {
    it(`converts cells with the same boundaries as cuts, ${from.num}/${from.den} to ${to.num}/${to.den}`, () => {
      const after = convertRate(build(from), to);
      const [a, b] = after.cells;
      expect([a.seq_in, a.seq_out]).toEqual([after.cuts[0].seq_in, after.cuts[0].seq_out]);
      expect(b.seq_in).toBe(a.seq_out);
      const ratio = (to.num * from.den) / (to.den * from.num);
      expect(b.seq_out).toBe(Math.round(41 * ratio));
    });
  }
});

describe('cell-undo-roundtrip', () => {
  const base = docWith(
    [cut('k', 60, 180, { cell_id: 'ck' }), cut('fr', 400, 450)],
    [cell('ck', 60, 180), cell('cm', 180, 240), cell('ce', 240, 300, { origin: 'beat' })],
  );
  const ops: Op[] = [
    { op: 'cell.add', args: { id: 'n', track: 1, seq_in: 300, seq_out: 360 } },
    { op: 'cell.resize', target_id: 'ck', args: { seq_in: 30 } },
    { op: 'cell.split', target_id: 'ck', args: { parts: 3 } },
    { op: 'cell.merge', args: { cell_ids: ['cm', 'ce'] } },
    { op: 'cell.fill_beat', args: { track: 1, from_frame: 0, to_frame: 600 } },
    { op: 'cell.remove', target_id: 'ck' },
    { op: 'cut.move', target_id: 'fr', args: { cell_id: 'cm' } },
  ];
  for (const op of ops) {
    it(`restores the document after ${op.op}`, () => {
      const applied = run(base, op);
      expect(applied.doc).not.toEqual(base);
      expect(applyInverse(applied.doc, applied.inverse)).toEqual(base);
    });
  }
  it('unbinds a cut that is moved away from its cell', () => {
    const moved = run(base, { op: 'cut.move', target_id: 'k', args: { seq_in: 500 } }).doc;
    expect(moved.cuts.find((item) => item.id === 'k')?.cell_id).toBeNull();
    expect(run(base, { op: 'cell.remove', target_id: 'ck' }).doc.cuts.find((item) => item.id === 'k')?.cell_id).toBeNull();
  });
});
