import type { AudioClip, Cut, Slot } from '../doc/types';
import { trackKind, type Geometry } from './layout';

export const GRAB_PX = 6;

export type DragSpec = { geo: Geometry; cut: Cut; dx: number; frame: number; over: number | 'new'; shift: boolean; playhead: number; room: number | null };
export type DragTarget = { track: number; seqIn: number; end: number; slot: Slot | null; fresh: boolean; block: 'overlap' | 'short' | null; snapFrame: number | null };

export function snapTargets(geo: Geometry, exceptId: string, playhead: number) {
  const frames = new Set<number>([playhead]);
  if (geo.grid) for (let beat = 0; beat <= geo.beats; beat++) frames.add(geo.beatFrame(beat));
  for (const marker of geo.doc.markers.list) frames.add(marker.frame);
  for (const item of geo.all) if (item.id !== exceptId) { frames.add(item.start); frames.add(item.end); }
  for (const clip of geo.doc.audio.clips) if (clip.id !== exceptId) { frames.add(clip.seq_in); frames.add(clip.seq_out); }
  return [...frames].sort((a, b) => a - b);
}

export function snapSpan(start: number, length: number, targets: number[], reach: number): { start: number; at: number | null } {
  let best: { shift: number; at: number } | null = null;
  for (const target of targets) {
    for (const shift of [target - start, target - (start + length)]) {
      if (Math.abs(shift) <= reach && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, at: target };
    }
  }
  return best ? { start: start + best.shift, at: best.at } : { start, at: null };
}

export function slideTarget(geo: Geometry, clip: AudioClip, dx: number, playhead: number) {
  const length = clip.seq_out - clip.seq_in;
  const free = Math.max(0, clip.seq_in + Math.round(dx / geo.pxPerFrame()));
  const { start, at } = snapSpan(free, length, snapTargets(geo, clip.id, playhead), GRAB_PX / geo.pxPerFrame());
  const seqIn = Math.max(0, start);
  return { seqIn, end: seqIn + length, snapFrame: at };
}

export function dragTarget({ geo, cut, dx, frame, over, shift, playhead, room }: DragSpec): DragTarget {
  const length = cut.seq_out - cut.seq_in;
  const fresh = over === 'new';
  const track = fresh ? Math.max(1, ...geo.all.map((item) => item.track)) + 1 : over;
  if (shift) {
    const slot = track === (cut.track ?? 1) ? cut.slot : null;
    return { track, seqIn: cut.seq_in, end: cut.seq_out, slot, fresh, block: geo.free(cut.seq_in, cut.seq_out, cut.id, track) ? null : 'overlap', snapFrame: null };
  }
  const bar = !fresh && trackKind(geo.grid, track) === 'beat' ? geo.bars.find((b) => b.start <= frame && frame < b.end) ?? geo.bars.at(-1) : undefined;
  if (bar) {
    const taken = !geo.free(bar.start, bar.end, cut.id, track);
    const short = room !== null && room < bar.end - bar.start - 1e-6;
    return { track, seqIn: bar.start, end: bar.end, slot: bar.slot, fresh, block: taken ? 'overlap' : short ? 'short' : null, snapFrame: null };
  }
  const free = Math.max(0, cut.seq_in + Math.round(dx / geo.pxPerFrame()));
  const { start: seqIn, at } = snapSpan(free, length, snapTargets(geo, cut.id, playhead), GRAB_PX / geo.pxPerFrame());
  const snappedIn = Math.max(0, seqIn);
  return { track, seqIn: snappedIn, end: snappedIn + length, slot: null, fresh, block: geo.free(snappedIn, snappedIn + length, cut.id, track) ? null : 'overlap', snapFrame: at };
}

export function changes(cut: Cut, target: DragTarget) {
  const same = cut.slot ? target.slot !== null && target.slot.from_marker === cut.slot.from_marker && target.slot.to_marker === cut.slot.to_marker : target.slot === null;
  return target.track !== (cut.track ?? 1) || target.seqIn !== cut.seq_in || !same;
}
