import { gridFrame } from '../doc/time';
import type { BeatGrid, Cut, EditDoc, Rational, Slate, Slot } from '../doc/types';

export const PX_PER_BEAT = 28;
export const PX_PER_SECOND = 56;

export type Item = { kind: 'cut'; id: string; cut: Cut; start: number; end: number } | { kind: 'slate'; id: string; slate: Slate; start: number; end: number };
export type Bar = { index: number; slot: Slot; start: number; end: number; empty: boolean };

export function fpsValue(fps: Rational) { return fps.num / fps.den; }

export class Geometry {
  readonly fps: Rational; readonly grid: BeatGrid | null; readonly items: Item[]; readonly bars: Bar[]; readonly frames: number; readonly beats: number;
  constructor(readonly doc: EditDoc) {
    this.fps = doc.sequence.fps; this.grid = doc.markers.beat_grid;
    const slateItems: Item[] = this.grid ? doc.slates.map((slate) => ({ kind: 'slate', id: slate.id, slate, start: this.beatFrame(slate.slot.from_marker), end: this.beatFrame(slate.slot.to_marker) })) : [];
    const cutItems: Item[] = doc.cuts.filter((cut) => (cut.track ?? 1) === 1).map((cut) => ({ kind: 'cut', id: cut.id, cut, start: cut.seq_in, end: cut.seq_out }));
    this.items = [...cutItems, ...slateItems].sort((a, b) => a.start - b.start);
    const content = Math.max(0, ...this.items.map((item) => item.end), ...doc.audio.clips.map((clip) => clip.seq_out));
    const minimum = this.grid ? this.beatFrame(this.grid.bars * 8) : Math.round(fpsValue(this.fps) * 30);
    const tail = this.grid ? this.beatFrame(this.grid.bars * 2) - this.beatFrame(0) : Math.round(fpsValue(this.fps) * 4);
    this.frames = Math.max(minimum, content + tail);
    this.beats = this.grid ? Math.ceil((this.frames - this.grid.offset_frame) / this.framesPerBeat()) : 0;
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
  pxPerFrame() { return this.grid ? PX_PER_BEAT / this.framesPerBeat() : PX_PER_SECOND / fpsValue(this.fps); }
  x(frame: number) { return frame * this.pxPerFrame(); }
  frameAt(x: number) { return Math.max(0, Math.round(x / this.pxPerFrame())); }
  width() { return this.x(this.frames); }
  nearestBeat(frame: number) { return this.grid ? Math.max(0, Math.round((frame - this.grid.offset_frame) / this.framesPerBeat())) : 0; }
  beatAt(frame: number) { return this.grid ? Math.floor((frame - this.grid.offset_frame) / this.framesPerBeat()) : -1; }
  free(start: number, end: number, except?: string) { return this.items.every((item) => item.id === except || item.end <= start || item.start >= end); }
  itemAt(frame: number) { return this.items.find((item) => item.start <= frame && frame < item.end) ?? null; }
  firstEmpty() { return this.bars.find((bar) => bar.empty) ?? null; }
  end() { return Math.max(0, ...this.items.map((item) => item.end)); }
}

export function slotLabel(slot: Slot | null) { return slot ? `비트 ${slot.from_marker + 1}–${slot.to_marker + 1}` : null; }
