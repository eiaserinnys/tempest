import { videoTrackCount } from '../../../../packages/edit-doc/src/tracks';
import { sec } from '../doc/time';
import type { Cell, Cut, Slot } from '../doc/types';
import { cuesOf } from '../shorts/local-ops';
import { clampCell } from './cells';
import { fpsValue, trackKind, type Geometry } from './layout';
import { dockOf } from './replace';

export const GRAB_PX = 6;

export type DragSpec = { geo: Geometry; cut: Cut; dx: number; frame: number; over: number | 'new'; shift: boolean; playhead: number; room: number | null; roomOf?: (cut: Cut) => number | null };
export type DragTarget = { track: number; seqIn: number; end: number; slot: Slot | null; cellId: string | null; fresh: boolean; block: 'overlap' | 'short' | null; snapFrame: number | null; swap: string | null };

export function snapTargets(geo: Geometry, exceptId: string, playhead: number, exceptCell?: string | null) {
  const frames = new Set<number>([playhead]);
  if (geo.grid) for (let beat = 0; beat <= geo.beats; beat++) frames.add(geo.beatFrame(beat));
  for (const marker of geo.doc.markers.list) frames.add(marker.frame);
  for (const item of geo.all) if (item.id !== exceptId) { frames.add(item.start); frames.add(item.end); }
  for (const box of geo.cells) if (box.id !== exceptCell) { frames.add(box.start); frames.add(box.end); }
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

export type Span = { id: string; seq_in: number; seq_out: number };

function spanTargets(geo: Geometry, span: Span, playhead: number, lang?: string) {
  const neighbors = lang === undefined ? [] : (cuesOf(geo.doc)[lang] ?? []).filter((cue) => cue.id !== span.id);
  return [...snapTargets(geo, span.id, playhead), ...neighbors.flatMap((cue) => [cue.seq_in, cue.seq_out])];
}

export function slideTarget(geo: Geometry, span: Span, dx: number, playhead: number, lang?: string) {
  const length = span.seq_out - span.seq_in;
  const free = Math.max(0, span.seq_in + Math.round(dx / geo.pxPerFrame()));
  const { start, at } = snapSpan(free, length, spanTargets(geo, span, playhead, lang), GRAB_PX / geo.pxPerFrame());
  const seqIn = Math.max(0, start);
  return { seqIn, end: seqIn + length, snapFrame: at };
}

export function spanEdgeTarget(geo: Geometry, span: Span, edge: 'in' | 'out', dx: number, playhead: number, lang?: string) {
  const from = edge === 'in' ? span.seq_in : span.seq_out;
  const snapped = snapSpan(from + Math.round(dx / geo.pxPerFrame()), 0, spanTargets(geo, span, playhead, lang), GRAB_PX / geo.pxPerFrame());
  const next = edge === 'in' ? Math.min(Math.max(snapped.start, 0), span.seq_out - 1) : Math.max(snapped.start, span.seq_in + 1);
  return { seqIn: edge === 'in' ? next : span.seq_in, end: edge === 'out' ? next : span.seq_out, snapFrame: next === snapped.at ? next : null };
}

export function dragTarget({ geo, cut, dx, frame, over, shift, playhead, room, roomOf }: DragSpec): DragTarget {
  const length = cut.seq_out - cut.seq_in;
  const fresh = over === 'new';
  const track = fresh ? videoTrackCount(geo.doc) + 1 : over;
  const short = (frames: number, has: number | null = room) => has !== null && has < frames - 1e-6;
  const at = (seqIn: number, end: number, rest: Partial<DragTarget>): DragTarget => ({ track, seqIn, end, slot: null, cellId: null, fresh, block: null, snapFrame: null, swap: null, ...rest });
  if (shift) {
    const slot = track === (cut.track ?? 1) ? cut.slot : null;
    return at(cut.seq_in, cut.seq_out, { slot, block: geo.free(cut.seq_in, cut.seq_out, cut.id, track) ? null : 'overlap' });
  }
  const mate = fresh ? undefined : geo.lane(track).find((item) => item.id !== cut.id && item.start <= frame && frame < item.end);
  const own = dockOf(geo, cut);
  const theirs = mate?.kind === 'cut' ? dockOf(geo, mate.cut) : null;
  if (mate?.kind === 'cut' && own && theirs && 'slot' in own === 'slot' in theirs) {
    const block = short(mate.end - mate.start) || short(length, roomOf?.(mate.cut) ?? null) ? 'short' : null;
    return at(mate.start, mate.end, { ...('slot' in theirs ? { slot: theirs.slot } : { cellId: theirs.id }), swap: mate.id, block });
  }
  const box = fresh ? undefined : geo.cellsOn(track).find((c) => c.start <= frame && frame < c.end && geo.vacant(c.start, c.end, track, cut.id));
  if (box) return at(box.start, box.end, { cellId: box.id, block: short(box.end - box.start) ? 'short' : null });
  const bar = !fresh && trackKind(geo.grid, track) === 'beat' ? geo.bars.find((b) => b.start <= frame && frame < b.end) ?? geo.bars.at(-1) : undefined;
  if (bar) {
    const open = geo.free(bar.start, bar.end, cut.id, track);
    const onItem = geo.lane(track).some((item) => item.id !== cut.id && item.start <= frame && frame < item.end);
    if (open || onItem) return at(bar.start, bar.end, { slot: bar.slot, block: !open ? 'overlap' : short(bar.end - bar.start) ? 'short' : null });
  }
  const wanted = Math.max(0, cut.seq_in + Math.round(dx / geo.pxPerFrame()));
  const snapped = snapSpan(wanted, length, snapTargets(geo, cut.id, playhead, cut.cell_id), GRAB_PX / geo.pxPerFrame());
  const seqIn = Math.max(0, snapped.start);
  return at(seqIn, seqIn + length, { block: geo.free(seqIn, seqIn + length, cut.id, track) ? null : 'overlap', snapFrame: snapped.at });
}

export function changes(cut: Cut, target: DragTarget) {
  if (target.cellId) return target.cellId !== cut.cell_id;
  const same = cut.slot ? target.slot !== null && target.slot.from_marker === cut.slot.from_marker && target.slot.to_marker === cut.slot.to_marker : target.slot === null;
  return target.track !== (cut.track ?? 1) || target.seqIn !== cut.seq_in || !same;
}

export type ResizeSpec = { geo: Geometry; cell: Cell; edge: 'in' | 'out'; frame: number; playhead: number; room: number | null };

export function resizeTarget({ geo, cell, edge, frame, playhead, room }: ResizeSpec) {
  const bound = geo.cells.find((box) => box.id === cell.id)?.bound;
  const snapped = snapSpan(frame, 0, snapTargets(geo, bound ?? '', playhead, cell.id), GRAB_PX / geo.pxPerFrame());
  let next = clampCell(geo.doc, cell.id, edge, snapped.start);
  if (room !== null) {
    const longest = Math.max(1, Math.floor(room + 1e-6));
    next = edge === 'in' ? Math.max(next, cell.seq_out - longest) : Math.min(next, cell.seq_in + longest);
  }
  return { seqIn: edge === 'in' ? next : cell.seq_in, seqOut: edge === 'out' ? next : cell.seq_out, snapFrame: next === snapped.at ? next : null };
}

export type TrimSpec = { geo: Geometry; cut: Cut; edge: 'in' | 'out'; frame: number; playhead: number; room: number | null };

export function trimTarget({ geo, cut, edge, frame, playhead, room }: TrimSpec) {
  const track = cut.track ?? 1;
  const fit = (slot: Slot | null, seqIn: number, end: number, delta: number, snapFrame: number | null) =>
    geo.free(seqIn, end, cut.id, track) ? { slot, seqIn, end, delta, snapFrame } : null;
  if (geo.grid && cut.slot) {
    const beat = geo.nearestBeat(frame);
    const slot = edge === 'in' ? { from_marker: Math.min(beat, cut.slot.to_marker - 1), to_marker: cut.slot.to_marker } : { from_marker: cut.slot.from_marker, to_marker: Math.max(beat, cut.slot.from_marker + 1) };
    const start = geo.beatFrame(slot.from_marker); const end = geo.beatFrame(slot.to_marker);
    return fit(slot, start, end, 0, edge === 'in' ? start : end);
  }
  const snapped = snapSpan(frame, 0, snapTargets(geo, cut.id, playhead, cut.cell_id), GRAB_PX / geo.pxPerFrame());
  const head = Math.floor(sec(cut.src_in_t) * fpsValue(geo.fps) / cut.speed + 1e-6);
  const longest = room === null ? Infinity : Math.max(cut.seq_out - cut.seq_in, Math.floor(room + 1e-6));
  const next = edge === 'in'
    ? Math.min(Math.max(snapped.start, 0, cut.seq_in - head), cut.seq_out - 1)
    : Math.max(Math.min(snapped.start, cut.seq_in + longest), cut.seq_in + 1);
  const delta = next - (edge === 'in' ? cut.seq_in : cut.seq_out);
  return fit(null, edge === 'in' ? next : cut.seq_in, edge === 'out' ? next : cut.seq_out, delta, next === snapped.at ? next : null);
}
