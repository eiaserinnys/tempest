import type { Cut, Slot } from '../doc/types';
import { trackKind, type Geometry } from './layout';

export const GRAB_PX = 6;

export type DragSpec = { geo: Geometry; cut: Cut; dx: number; frame: number; over: number | 'new'; shift: boolean; playhead: number; room: number | null };
export type DragTarget = { track: number; seqIn: number; end: number; slot: Slot | null; fresh: boolean; block: 'overlap' | 'short' | null };

function snapped(geo: Geometry, cut: Cut, track: number, seqIn: number, playhead: number) {
  const length = cut.seq_out - cut.seq_in;
  const others = geo.lane(track).filter((item) => item.id !== cut.id);
  const reach = GRAB_PX / geo.pxPerFrame();
  const shifts = [
    ...[...others.map((item) => item.end), playhead].map((edge) => edge - seqIn),
    ...[...others.map((item) => item.start), playhead].map((edge) => edge - (seqIn + length)),
  ].filter((shift) => Math.abs(shift) <= reach);
  const nearest = shifts.sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? 0;
  return Math.max(0, seqIn + nearest);
}

export function dragTarget({ geo, cut, dx, frame, over, shift, playhead, room }: DragSpec): DragTarget {
  const length = cut.seq_out - cut.seq_in;
  const fresh = over === 'new';
  const track = fresh ? Math.max(1, ...geo.all.map((item) => item.track)) + 1 : over;
  if (shift) {
    const slot = track === (cut.track ?? 1) ? cut.slot : null;
    return { track, seqIn: cut.seq_in, end: cut.seq_out, slot, fresh, block: geo.free(cut.seq_in, cut.seq_out, cut.id, track) ? null : 'overlap' };
  }
  const bar = !fresh && trackKind(geo.grid, track) === 'beat' ? geo.bars.find((b) => b.start <= frame && frame < b.end) ?? geo.bars.at(-1) : undefined;
  if (bar) {
    const taken = !geo.free(bar.start, bar.end, cut.id, track);
    const short = room !== null && room < bar.end - bar.start - 1e-6;
    return { track, seqIn: bar.start, end: bar.end, slot: bar.slot, fresh, block: taken ? 'overlap' : short ? 'short' : null };
  }
  const seqIn = snapped(geo, cut, track, Math.max(0, cut.seq_in + Math.round(dx / geo.pxPerFrame())), playhead);
  return { track, seqIn, end: seqIn + length, slot: null, fresh, block: geo.free(seqIn, seqIn + length, cut.id, track) ? null : 'overlap' };
}

export function changes(cut: Cut, target: DragTarget) {
  const same = cut.slot ? target.slot !== null && target.slot.from_marker === cut.slot.from_marker && target.slot.to_marker === cut.slot.to_marker : target.slot === null;
  return target.track !== (cut.track ?? 1) || target.seqIn !== cut.seq_in || !same;
}
