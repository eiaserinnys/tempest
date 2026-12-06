import type { Cut, EditDoc } from '@tempest/contracts';
import { reflowSlots } from './grid.js';
import { add, framesToTime, type Fps } from './time.js';

const OUTPUT_DOUBLING_LIMIT = 50;
const fpsValue = (fps: Fps) => fps.num / fps.den;

export function editRateFor(out: Fps): Fps {
  return fpsValue(out) < OUTPUT_DOUBLING_LIMIT ? { num: out.num * 2, den: out.den } : { ...out };
}

export const sameRate = (a: Fps, b: Fps) => a.num * b.den === b.num * a.den;

type Span = { seq_in: number; seq_out: number };
const span = (item: Span, scale: (frame: number) => number) => {
  const start = scale(item.seq_in); item.seq_in = start; item.seq_out = Math.max(start + 1, scale(item.seq_out));
};

function snapNeighbours(doc: EditDoc, old: Map<string, Span>, scaled: Map<string, Span>) {
  const fps = doc.sequence.fps;
  for (const cut of doc.cuts.filter((item) => item.slot)) {
    const was = old.get(cut.id)!; const converted = scaled.get(cut.id)!;
    const neighbours = doc.cuts.filter((item) => !item.slot && item.track === cut.track && item.id !== cut.id);
    if (cut.seq_in !== converted.seq_in) for (const other of neighbours) if (old.get(other.id)!.seq_out === was.seq_in) trimEnd(other, cut.seq_in, fps);
    if (cut.seq_out !== converted.seq_out) for (const other of neighbours) if (old.get(other.id)!.seq_in === was.seq_out) trimStart(other, cut.seq_out, fps);
  }
}

function trimEnd(cut: Cut, frame: number, fps: Fps) {
  if (frame <= cut.seq_in) return;
  const delta = framesToTime(frame - cut.seq_out, fps, cut.speed);
  cut.src_out_t = add(cut.src_out_t, delta); cut.seq_out = frame;
}

function trimStart(cut: Cut, frame: number, fps: Fps) {
  if (frame >= cut.seq_out) return;
  cut.src_in_t = add(cut.src_in_t, framesToTime(frame - cut.seq_in, fps, cut.speed)); cut.seq_in = frame;
  if (cut.src_in_t.num < 0) {
    const shift = { num: -cut.src_in_t.num, den: cut.src_in_t.den };
    cut.src_in_t = { num: 0, den: 1 }; cut.src_out_t = add(cut.src_out_t, shift);
  }
}

export function convertRate(source: EditDoc, to: Fps): EditDoc {
  const doc = structuredClone(source); const from = doc.sequence.fps;
  const ratio = (to.num * from.den) / (to.den * from.num);
  doc.sequence.fps = { num: to.num, den: to.den };
  if (ratio === 1) return doc;
  const scale = (frame: number) => Math.round(frame * ratio);
  const old = new Map(doc.cuts.map((cut) => [cut.id, { seq_in: cut.seq_in, seq_out: cut.seq_out }]));

  doc.sequence.length = scale(doc.sequence.length);
  if (doc.markers.beat_grid) doc.markers.beat_grid.offset_frame = scale(doc.markers.beat_grid.offset_frame);
  for (const marker of doc.markers.list) marker.frame = scale(marker.frame);
  for (const cut of doc.cuts) { span(cut, scale); cut.dissolve_in = scale(cut.dissolve_in); cut.dissolve_out = scale(cut.dissolve_out); }
  for (const cell of doc.cells) span(cell, scale);
  for (const cue of Object.values(doc.texts).flat()) {
    span(cue, scale);
    for (const step of cue.steps ?? []) step.offset = scale(step.offset);
  }
  for (const style of Object.values(doc.text_slots)) { style.anim_in.dur = scale(style.anim_in.dur); style.anim_out.dur = scale(style.anim_out.dur); }
  for (const clip of doc.audio.clips) { span(clip, scale); clip.fade_in = scale(clip.fade_in); clip.fade_out = scale(clip.fade_out); }
  for (const mute of doc.audio.mutes) {
    mute.from = scale(mute.from); mute.to = Math.max(mute.from + 1, scale(mute.to));
  }

  const scaled = new Map(doc.cuts.map((cut) => [cut.id, { seq_in: cut.seq_in, seq_out: cut.seq_out }]));
  if (doc.markers.beat_grid) { reflowSlots(doc); snapNeighbours(doc, old, scaled); }
  return doc;
}

