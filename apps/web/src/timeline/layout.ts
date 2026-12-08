import { docEnd, gridFrame } from '../doc/time';
import type { BeatGrid, Cell, Cut, EditDoc, Rational, Slate, Slot } from '../doc/types';

export const PX_PER_BEAT = 28;
export const PX_PER_SECOND = 56;
export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 16;
export const clampZoom = (zoom: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));

export type Item = { kind: 'cut'; id: string; cut: Cut; start: number; end: number; track: number; alpha?: boolean } | { kind: 'slate'; id: string; slate: Slate; start: number; end: number; track: number };
export type Bar = { index: number; slot: Slot; start: number; end: number; empty: boolean };
export type CellBox = { id: string; cell: Cell; track: number; start: number; end: number; empty: boolean; bound: string | null };

export function fpsValue(fps: Rational) { return fps.num / fps.den; }
export const trackKind = (grid: BeatGrid | null, track: number): 'beat' | 'free' => (grid && track === 1 ? 'beat' : 'free');

function topmost(items: Item[]): Item[] {
  const edges = [...new Set(items.flatMap((item) => [item.start, item.end]))].sort((a, b) => a - b);
  const pieces: Item[] = [];
  let owner: Item | null = null;
  for (let k = 0; k < edges.length - 1; k++) {
    const start = edges[k]; const end = edges[k + 1];
    let top: Item | null = null;
    for (const item of items) if (item.start <= start && start < item.end && (!top || item.track > top.track)) top = item;
    if (!top) { owner = null; continue; }
    if (top === owner) { pieces[pieces.length - 1] = { ...pieces[pieces.length - 1], end }; continue; }
    owner = top;
    pieces.push({ ...top, id: start === top.start ? top.id : `${top.id}@${start}`, start, end });
  }
  return pieces;
}

export function layerAlpha(cut: Cut, frame: number) {
  const fadeIn = cut.dissolve_in ? (frame - cut.seq_in) / cut.dissolve_in : 1;
  const fadeOut = cut.dissolve_out ? 1 - (frame - cut.seq_in - Math.max(0, cut.seq_out - cut.seq_in - cut.dissolve_out)) / cut.dissolve_out : 1;
  return cut.opacity * Math.min(1, Math.max(0, fadeIn)) * Math.min(1, Math.max(0, fadeOut));
}

export const markAlpha = (items: Item[], sources: Map<string, { alpha: boolean }>): Item[] =>
  items.map((item) => (item.kind === 'cut' && sources.get(item.cut.media)?.alpha ? { ...item, alpha: true } : item));

function covers(item: Item, frame: number) {
  if (item.kind === 'slate') return true;
  if (item.alpha) return false;
  if (item.cut.layout) return true;
  const { scale, pos } = item.cut.motion;
  return scale >= 1 && pos[0] === 0.5 && pos[1] === 0.5 && layerAlpha(item.cut, frame) >= 1;
}

export function layersAt(items: Item[], frame: number): Item[] {
  const tracks = new Map<number, Item>();
  for (const item of items) if (item.start <= frame && frame < item.end) tracks.set(item.track, item);
  const layers = [...tracks.values()].sort((a, b) => a.track - b.track);
  let bottom = layers.length - 1;
  while (bottom > 0 && !covers(layers[bottom], frame)) bottom -= 1;
  return layers.slice(Math.max(0, bottom));
}

export function layerEdges(items: Item[]) {
  const edges = items.flatMap((item) => item.kind === 'slate' ? [item.start, item.end] : [
    item.start, item.end,
    ...(item.cut.dissolve_in ? [item.cut.seq_in + item.cut.dissolve_in] : []),
    ...(item.cut.dissolve_out ? [item.cut.seq_out - item.cut.dissolve_out + 1] : []),
  ]);
  return [...new Set(edges)].sort((a, b) => a - b);
}

export function layersAhead(items: Item[], edges: number[], frame: number, until: number) {
  let before = layersAt(items, frame);
  const wanted = before.map((item) => ({ item, at: frame, now: true }));
  for (const edge of edges) {
    if (edge <= frame) continue;
    if (edge > until) break;
    const next = layersAt(items, edge);
    for (const item of next) if (!before.some((other) => other.id === item.id)) wanted.push({ item, at: edge, now: false });
    before = next;
  }
  return wanted;
}

export class Geometry {
  readonly fps: Rational; readonly grid: BeatGrid | null; readonly all: Item[]; readonly items: Item[]; readonly shown: Item[]; readonly bars: Bar[]; readonly cells: CellBox[]; readonly frames: number; readonly beats: number;
  private readonly lanes = new Map<number, Item[]>();
  readonly zoom: number; readonly minZoom: number;
  constructor(readonly doc: EditDoc, zoom = 1, readonly view = 0) {
    this.fps = doc.sequence.fps; this.grid = doc.markers.beat_grid;
    const slateItems: Item[] = this.grid ? doc.slates.map((slate) => ({ kind: 'slate', id: slate.id, slate, start: this.beatFrame(slate.slot.from_marker), end: this.beatFrame(slate.slot.to_marker), track: 1 })) : [];
    const cutItems: Item[] = doc.cuts.map((cut) => ({ kind: 'cut', id: cut.id, cut, start: cut.seq_in, end: cut.seq_out, track: cut.track ?? 1 }));
    this.all = [...cutItems, ...slateItems].sort((a, b) => a.start - b.start);
    for (const item of this.all) { const lane = this.lanes.get(item.track); if (lane) lane.push(item); else this.lanes.set(item.track, [item]); }
    this.items = this.lane(1);
    this.shown = topmost(this.all);
    this.cells = doc.cells.map((cell) => ({
      id: cell.id, cell, track: cell.track, start: cell.seq_in, end: cell.seq_out, empty: this.vacant(cell.seq_in, cell.seq_out, cell.track), bound: doc.cuts.find((cut) => cut.cell_id === cell.id)?.id ?? null,
    })).sort((a, b) => a.start - b.start);
    const cueEnds = Object.values((doc.texts ?? {}) as Record<string, { seq_out: number }[]>).flat().map((cue) => cue.seq_out);
    const content = Math.max(0, ...this.all.map((item) => item.end), ...this.cells.map((box) => box.end), ...doc.audio.clips.map((clip) => clip.seq_out), ...cueEnds);
    const minimum = this.grid ? this.beatFrame(this.grid.bars * 8) : Math.round(fpsValue(this.fps) * 30);
    const tail = this.grid ? this.beatFrame(this.grid.bars * 2) - this.beatFrame(0) : Math.round(fpsValue(this.fps) * 4);
    const length = Math.max(minimum, content + tail);
    this.beats = this.grid ? Math.ceil((length - this.grid.offset_frame) / this.framesPerBeat() / this.grid.bars) * this.grid.bars : 0;
    this.frames = this.grid ? Math.max(length, this.beatFrame(this.beats)) : length;
    this.minZoom = view > 0 ? clampZoom((view - 1) / (this.frames * this.basePxPerFrame())) : ZOOM_MIN;
    this.zoom = Math.max(this.minZoom, clampZoom(zoom));
    const bars: Bar[] = [];
    if (this.grid) {
      const size = this.grid.bars;
      for (let index = 0; index * size < this.beats; index++) {
        const slot = { from_marker: index * size, to_marker: (index + 1) * size };
        const start = this.beatFrame(slot.from_marker); const end = this.beatFrame(slot.to_marker);
        bars.push({ index, slot, start, end, empty: this.free(start, end) });
      }
    }
    this.bars = bars;
  }
  framesPerBeat() { return this.grid ? (60 / this.grid.bpm) * fpsValue(this.fps) : fpsValue(this.fps); }
  beatFrame(beat: number) { return this.grid ? gridFrame(this.grid, beat, this.fps) : 0; }
  private basePxPerFrame() { return this.grid ? PX_PER_BEAT / this.framesPerBeat() : PX_PER_SECOND / fpsValue(this.fps); }
  pxPerFrame() { return this.basePxPerFrame() * this.zoom; }
  x(frame: number) { return frame * this.pxPerFrame(); }
  frameAt(x: number) { return Math.max(0, Math.round(x / this.pxPerFrame())); }
  width() { return this.x(this.frames); }
  nearestBeat(frame: number) { return this.grid ? Math.max(0, Math.round((frame - this.grid.offset_frame) / this.framesPerBeat())) : 0; }
  beatAt(frame: number) { return this.grid ? Math.floor((frame - this.grid.offset_frame) / this.framesPerBeat()) : -1; }
  lane(track: number) { return this.lanes.get(track) ?? []; }
  vacant(start: number, end: number, track: number, except?: string) { return this.lane(track).every((item) => item.id === except || item.end <= start || item.start >= end); }
  free(start: number, end: number, except?: string, track = 1) {
    const own = this.doc.cuts.find((cut) => cut.id === except)?.cell_id;
    return this.vacant(start, end, track, except) && this.cells.every((box) => box.track !== track || box.id === own || box.end <= start || box.start >= end);
  }
  cellsOn(track: number) { return this.cells.filter((box) => box.track === track); }
  itemAt(frame: number) { return this.shown.find((item) => item.start <= frame && frame < item.end) ?? null; }
  mainItemAt(frame: number) { return this.items.find((item) => item.start <= frame && frame < item.end) ?? null; }
  firstEmpty() { return this.bars.find((bar) => bar.empty) ?? null; }
  fillEnd() {
    if (!this.grid) return 0;
    const content = Math.max(this.beatFrame(this.grid.bars * 8), ...this.all.map((item) => item.end), ...this.doc.audio.clips.map((clip) => clip.seq_out));
    let beat = 0;
    while (this.beatFrame(beat) < content) beat += this.grid.bars;
    return this.beatFrame(beat);
  }
  end() { return Math.max(0, ...this.all.map((item) => item.end), ...this.cellsOn(1).map((box) => box.end)); }
  docEnd() { return docEnd(this.doc); }
}

export function slotLabel(slot: Slot | null) { return slot ? `비트 ${slot.from_marker + 1}–${slot.to_marker + 1}` : null; }
