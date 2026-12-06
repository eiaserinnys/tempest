import type { Cell, Cut, EditDoc } from '@tempest/contracts';
import { need, OpError, type OpContext } from './context.js';
import { gridFrame } from './grid.js';
import { checkRange } from './range.js';
import { add, framesToTime } from './time.js';

export type Occupied = { kind: 'cut' | 'slate' | 'cell'; id: string; start: number; end: number };
export type Exclusion = { cellIds?: Set<string>; cutIds?: Set<string> };

export function slateSpans(doc: EditDoc) {
  if (!doc.markers.beat_grid) return [];
  return doc.slates.map((slate) => ({ id: slate.id, start: gridFrame(doc, slate.slot.from_marker), end: gridFrame(doc, slate.slot.to_marker) }));
}

export function occupiedSpans(doc: EditDoc, track: number, exclude: Exclusion = {}): Occupied[] {
  const spans: Occupied[] = [
    ...doc.cuts.filter((cut) => cut.track === track && !exclude.cutIds?.has(cut.id)).map((cut) => ({ kind: 'cut' as const, id: cut.id, start: cut.seq_in, end: cut.seq_out })),
    ...(track === 1 ? slateSpans(doc).map((slate) => ({ kind: 'slate' as const, ...slate })) : []),
    ...doc.cells.filter((cell) => cell.track === track && !exclude.cellIds?.has(cell.id)).map((cell) => ({ kind: 'cell' as const, id: cell.id, start: cell.seq_in, end: cell.seq_out })),
  ];
  return spans.filter((span) => span.end > span.start).sort((a, b) => a.start - b.start || a.end - b.end);
}

export function createCellBounds(doc: EditDoc, track: number, clickFrame: number, defaultFrames?: number) {
  const length = defaultFrames ?? Math.round(doc.sequence.fps.num / doc.sequence.fps.den);
  const spans = occupiedSpans(doc, track);
  if (clickFrame < 0 || spans.some((span) => span.start <= clickFrame && clickFrame < span.end)) return null;
  const left = Math.max(0, ...spans.filter((span) => span.end <= clickFrame).map((span) => span.end));
  const right = Math.min(Infinity, ...spans.filter((span) => span.start > clickFrame).map((span) => span.start));
  if (right - clickFrame >= length) return { seq_in: clickFrame, seq_out: clickFrame + length };
  return { seq_in: Math.max(left, right - length), seq_out: right };
}

export const boundCuts = (doc: EditDoc, cellId: string) => doc.cuts.filter((cut) => cut.cell_id === cellId);

export function cellWalls(doc: EditDoc, cell: Cell) {
  const bound = new Set(boundCuts(doc, cell.id).map((cut) => cut.id));
  return occupiedSpans(doc, cell.track, { cellIds: new Set([cell.id]), cutIds: bound });
}

export function clampCellResize(doc: EditDoc, cellId: string, edge: 'in' | 'out', wantedFrame: number) {
  const cell = need(doc.cells.find((item) => item.id === cellId), `cell not found: ${cellId}`);
  const walls = cellWalls(doc, cell);
  if (edge === 'in') {
    const floor = Math.max(0, ...walls.filter((wall) => wall.end <= cell.seq_in).map((wall) => wall.end));
    return Math.min(Math.max(wantedFrame, floor), cell.seq_out - 1);
  }
  const ceiling = Math.min(Infinity, ...walls.filter((wall) => wall.start >= cell.seq_out).map((wall) => wall.start));
  return Math.max(Math.min(wantedFrame, ceiling), cell.seq_in + 1);
}

export function assertFree(doc: EditDoc, track: number, start: number, end: number, exclude: Exclusion = {}) {
  if (start < 0 || end <= start) throw new OpError('cell must span at least one frame from frame 0 on');
  const hit = occupiedSpans(doc, track, exclude).find((span) => span.start < end && span.end > start);
  if (hit) throw new OpError(`cell overlaps ${hit.kind} ${hit.id}`);
}

export function fitCutToCell(doc: EditDoc, cut: Cut, cell: Cell, ctx: OpContext) {
  cut.seq_in = cell.seq_in; cut.seq_out = cell.seq_out;
  cut.src_out_t = add(cut.src_in_t, framesToTime(cell.seq_out - cell.seq_in, doc.sequence.fps, cut.speed));
  checkRange(ctx, cut.media, cut.src_in_t, cut.src_out_t);
}

export function bindCutToCell(doc: EditDoc, cut: Cut, cellId: string, ctx: OpContext, track?: number) {
  const cell = need(doc.cells.find((item) => item.id === cellId), `cell not found: ${cellId}`);
  if (track !== undefined && track !== cell.track) throw new OpError('track does not match the cell');
  if (doc.cuts.some((other) => other.id !== cut.id && other.cell_id === cell.id)) throw new OpError(`cell already has a cut: ${cell.id}`);
  cut.track = cell.track; cut.cell_id = cell.id; cut.slot = null;
  fitCutToCell(doc, cut, cell, ctx);
}

export function unbindIfOffCell(doc: EditDoc, cut: Cut) {
  if (!cut.cell_id) return;
  const cell = doc.cells.find((item) => item.id === cut.cell_id);
  if (!cell || cell.track !== cut.track || cell.seq_in !== cut.seq_in || cell.seq_out !== cut.seq_out) cut.cell_id = null;
}
