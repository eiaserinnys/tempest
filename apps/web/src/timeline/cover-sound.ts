import type { Cell, Cut, Edit, EditDoc, Op } from '../doc/types';
import { removeClip, setAudio } from './ops';
import { soleSounds } from './sync-sound';

type Span = { track?: number; seq_in: number; seq_out: number };
const trackOf = (item: Span) => item.track ?? 1;

function hidden(under: Cut, spans: Span[]) {
  let reached = under.seq_in;
  for (const span of spans.filter((other) => trackOf(other) > trackOf(under)).sort((a, b) => a.seq_in - b.seq_in)) {
    if (span.seq_in > reached) break;
    reached = Math.max(reached, span.seq_out);
  }
  return reached >= under.seq_out;
}

function silenceCovered(doc: EditDoc, filled: Cell): Op[] {
  const spans = [...doc.cuts, filled];
  const covered = doc.cuts.filter((cut) => trackOf(cut) < filled.track && cut.seq_in < filled.seq_out && cut.seq_out > filled.seq_in && hidden(cut, spans));
  return [...covered.filter((cut) => cut.audio).map((cut) => setAudio(cut, null)), ...soleSounds(doc, covered).map(removeClip)];
}

export const withCover = (ops: Op[]): Edit => (doc: EditDoc) => {
  const filled = doc.cells.find((cell) => ops.some((op) => op.args?.cell_id === cell.id));
  return filled ? [...ops, ...silenceCovered(doc, filled)] : ops;
};
