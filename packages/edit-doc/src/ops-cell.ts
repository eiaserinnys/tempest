import type { Cell, DocOpArgs, DocOpName, EditDoc } from '@tempest/contracts';
import { assertFree, boundCuts, fitCutToCell, occupiedSpans, slateSpans } from './cells.js';
import { need, OpError, unique, type Handler, type OpContext } from './context.js';
import { gridFrame } from './grid.js';

const findCell = (doc: EditDoc, id: string | undefined) => need(doc.cells.find((cell) => cell.id === id), `cell not found: ${id}`);

function freshId(cells: Cell[], base: string) {
  let id = base; let n = 2;
  while (cells.some((cell) => cell.id === id)) id = `${base}_${n++}`;
  return id;
}

function mergeCells(doc: EditDoc, args: DocOpArgs<'cell.merge'>, ctx: OpContext) {
  const cells = args.cell_ids.map((id) => findCell(doc, id)).sort((a, b) => a.seq_in - b.seq_in);
  if (new Set(args.cell_ids).size !== cells.length) throw new OpError('cell_ids must be unique');
  const track = cells[0].track;
  if (cells.some((cell) => cell.track !== track)) throw new OpError('cells must be on the same track');
  if (cells.some((cell, index) => index > 0 && cells[index - 1].seq_out !== cell.seq_in)) throw new OpError('cells must be consecutive');
  const start = cells[0].seq_in; const end = cells[cells.length - 1].seq_out;
  const ids = new Set(cells.map((cell) => cell.id)); const bound = doc.cuts.filter((cut) => cut.cell_id !== null && ids.has(cut.cell_id));
  const boundIds = new Set(bound.map((cut) => cut.id));
  const freeCut = doc.cuts.find((cut) => cut.track === track && !boundIds.has(cut.id) && cut.seq_in < end && cut.seq_out > start);
  if (freeCut) throw new OpError(`cut is not in the cells: ${freeCut.id}`);
  const slates = track === 1 ? slateSpans(doc).filter((slate) => slate.start < end && slate.end > start) : [];
  const straddling = slates.find((slate) => slate.start < start || slate.end > end);
  if (straddling) throw new OpError(`slate crosses the merged range: ${straddling.id}`);
  const items = [
    ...bound.map((cut) => ({ start: cut.seq_in, cut, slate: undefined as string | undefined })),
    ...slates.map((slate) => ({ start: slate.start, cut: undefined, slate: slate.id })),
  ].sort((a, b) => a.start - b.start);
  if (items.length >= 2 && !args.drop_items) throw new OpError('merged cells hold two or more items; set drop_items to keep only the first');
  const [first, ...rest] = items;
  if (rest.length && !first.cut) throw new OpError('a slate cannot fill a merged cell');
  const survivor = cells[0]; survivor.seq_out = end;
  survivor.origin = cells.every((cell) => cell.origin === 'beat') ? 'beat' : 'manual';
  doc.cells = doc.cells.filter((cell) => cell === survivor || !ids.has(cell.id));
  const dropCuts = new Set(rest.flatMap((item) => (item.cut ? [item.cut.id] : [])));
  const dropSlates = new Set(rest.flatMap((item) => (item.slate ? [item.slate] : [])));
  doc.cuts = doc.cuts.filter((cut) => !dropCuts.has(cut.id)); doc.slates = doc.slates.filter((slate) => !dropSlates.has(slate.id));
  if (first?.cut) { first.cut.cell_id = survivor.id; fitCutToCell(doc, first.cut, survivor, ctx); }
}

function fillBeat(doc: EditDoc, args: DocOpArgs<'cell.fill_beat'>) {
  const grid = doc.markers.beat_grid;
  if (!grid) throw new OpError('beat grid is not set');
  if (args.to_frame <= args.from_frame) throw new OpError('to_frame must follow from_frame');
  doc.cells = doc.cells.filter((cell) => !(cell.track === args.track && cell.origin === 'beat' && boundCuts(doc, cell.id).length === 0));
  const walls = occupiedSpans(doc, args.track);
  for (let bar = 0; gridFrame(doc, bar * grid.bars) < args.to_frame; bar++) {
    const lo = Math.max(gridFrame(doc, bar * grid.bars), args.from_frame, 0); const hi = Math.min(gridFrame(doc, (bar + 1) * grid.bars), args.to_frame);
    let cursor = lo;
    const gaps: [number, number][] = [];
    for (const wall of walls) {
      if (wall.end <= cursor) continue;
      if (wall.start >= hi) break;
      if (wall.start > cursor) gaps.push([cursor, wall.start]);
      cursor = Math.max(cursor, wall.end);
    }
    if (cursor < hi) gaps.push([cursor, hi]);
    for (const [from, to] of gaps) doc.cells.push({ id: freshId(doc.cells, `bt${args.track}_${from}`), rev: 0, track: args.track, seq_in: from, seq_out: to, origin: 'beat' });
  }
}

export const cellHandlers: { [N in Extract<DocOpName, `cell.${string}`>]: Handler<DocOpArgs<N>> } = {
  'cell.add': (doc, args) => {
    unique(doc.cells, args.id); assertFree(doc, args.track, args.seq_in, args.seq_out);
    doc.cells.push({ id: args.id, rev: 0, track: args.track, seq_in: args.seq_in, seq_out: args.seq_out, origin: args.origin ?? 'manual' });
    return { id: args.id };
  },
  'cell.resize': (doc, args, target, ctx) => {
    const cell = findCell(doc, target); const seqIn = args.seq_in ?? cell.seq_in; const seqOut = args.seq_out ?? cell.seq_out;
    assertFree(doc, cell.track, seqIn, seqOut, { cellIds: new Set([cell.id]), cutIds: new Set(boundCuts(doc, cell.id).map((cut) => cut.id)) });
    cell.seq_in = seqIn; cell.seq_out = seqOut;
    for (const cut of boundCuts(doc, cell.id)) fitCutToCell(doc, cut, cell, ctx);
  },
  'cell.remove': (doc, _args, target) => {
    const cell = findCell(doc, target);
    for (const cut of boundCuts(doc, cell.id)) cut.cell_id = null;
    doc.cells.splice(doc.cells.indexOf(cell), 1);
  },
  'cell.split': (doc, args, target, ctx) => {
    const cell = findCell(doc, target); const length = cell.seq_out - cell.seq_in;
    const edges = Array.from({ length: args.parts + 1 }, (_, k) => Math.round(cell.seq_in + (length * k) / args.parts));
    if (edges.some((edge, k) => k > 0 && edge <= edges[k - 1])) throw new OpError('cell is too short to split');
    const rest: Cell[] = [];
    for (let k = 1; k < args.parts; k++) rest.push({ id: freshId([...doc.cells, ...rest], `${cell.id}_p${k + 1}`), rev: 0, track: cell.track, seq_in: edges[k], seq_out: edges[k + 1], origin: cell.origin });
    const bound = boundCuts(doc, cell.id);
    cell.seq_out = edges[1];
    doc.cells.splice(doc.cells.indexOf(cell) + 1, 0, ...rest);
    for (const cut of bound) fitCutToCell(doc, cut, cell, ctx);
  },
  'cell.merge': (doc, args, _target, ctx) => mergeCells(doc, args, ctx),
  'cell.fill_beat': (doc, args) => fillBeat(doc, args),
};
