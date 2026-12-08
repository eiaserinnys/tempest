import type { Cut, EditDoc } from '@tempest/contracts';
import { OpError } from './context.js';
import { add, framesToTime, seqLength } from './time.js';

export function gridFrame(doc: EditDoc, marker: number) {
  const grid = doc.markers.beat_grid;
  if (!grid) throw new OpError('beat grid is not set');
  const fps = doc.sequence.fps;
  return grid.offset_frame + Math.round(((marker * 60) / grid.bpm) * (fps.num / fps.den));
}

export function slateSpans(doc: EditDoc) {
  if (!doc.markers.beat_grid) return [];
  return doc.slates
    .map((slate) => ({ slate, start: gridFrame(doc, slate.slot.from_marker), end: gridFrame(doc, slate.slot.to_marker) }))
    .filter(({ start, end }) => end > start);
}

export function place(doc: EditDoc, cut: Cut) {
  const fps = doc.sequence.fps;
  if (cut.slot) {
    cut.seq_in = gridFrame(doc, cut.slot.from_marker); cut.seq_out = gridFrame(doc, cut.slot.to_marker);
    if (cut.seq_out <= cut.seq_in) throw new OpError('slot must span at least one frame');
    cut.src_out_t = add(cut.src_in_t, framesToTime(cut.seq_out - cut.seq_in, fps, cut.speed));
    return;
  }
  cut.seq_out = cut.seq_in + seqLength(cut.src_in_t, cut.src_out_t, cut.speed, fps);
}

export function reflowSlots(doc: EditDoc) {
  const changed: string[] = [];
  for (const cut of doc.cuts.filter((item) => item.slot)) {
    const length = cut.seq_out - cut.seq_in; place(doc, cut);
    if (cut.seq_out - cut.seq_in !== length) changed.push(cut.id);
  }
  return changed;
}
