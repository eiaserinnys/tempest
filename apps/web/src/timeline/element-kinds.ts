import { cellWalls } from '../../../../packages/edit-doc/src/cells';
import { audioTrackNames, freeAudioTrackName, videoTrackCount } from '../../../../packages/edit-doc/src/tracks';
import { gridFrame, sec } from '../doc/time';
import type { AudioClip, Cell, Cut, Edit, EditDoc, Op, Rational, Slate } from '../doc/types';
import { cuesOf, type Cue } from '../shorts/local-ops';
import { clampCell } from './cells';
import { changes, dragTarget, GRAB_PX, resizeTarget, slideTarget, snapSpan, snapTargets, spanEdgeTarget, trimTarget } from './drag-target';
import type { Press } from './keys';
import { Geometry } from './layout';
import { clipFit, clipLimits, leaveCell, moveClip, moveCut, moveSlate, onCell, onClip, onCut, onSlate, onText, removeCell, removeClip, removeCue, removeItem, resizeCell, slipClip, slipFit, timeCue, trimClipStart, trimFree, trimSlot, updateClip } from './ops';
import { swapCuts } from './replace';
import { slipOps, syncSounds } from './sync-sound';

export type TrackKey = number | string;
export type DragState = { id: string; mode: 'move' | 'in' | 'out'; dx: number; frame: number; over: TrackKey | 'new' | null; shift: boolean };
export type Env = { geo: Geometry; playhead: number; room: (cut: Cut) => number | null; duration: (media: string) => number | null };
export type Target = { track: TrackKey; seqIn: number; end: number; fresh: boolean; block: 'overlap' | 'short' | null; snapFrame: number | null };
export type Direction = 'up' | 'down';

type Plan = { target: Target; press: Press | null };
export type Element = {
  id: string; name: '컷' | '소리' | '자막' | '슬레이트' | '칸'; lane: 'video' | 'audio' | 'text'; track: TrackKey; start: number; end: number;
  tracks: TrackKey[];
  toTrack: (track: TrackKey) => Op[] | null;
  plan: (env: Env, state: DragState) => Plan | null;
  nudge: (delta: number) => Press | null;
  remove: Edit;
};

const place = (track: TrackKey, seqIn: number, end: number, rest: Partial<Target> = {}): Target => ({ track, seqIn, end, fresh: false, block: null, snapFrame: null, ...rest });
const nudged = (id: string, delta: number, build: (base: EditDoc, amount: number) => Op[] | null): Press =>
  [(base, { amount }) => (amount ? build(base, amount) : null), { merge: `nudge:${id}`, amount: delta, idle: true }];
const fixed = { tracks: [], toTrack: () => null };
const videoTracks = (doc: EditDoc) => { const top = videoTrackCount(doc); return Array.from({ length: top }, (_, i) => top - i); };

function cutElement(doc: EditDoc, cut: Cut): Element {
  const { id } = cut;
  const track = cut.track ?? 1;
  const tracks = videoTracks(doc);
  return {
    id, name: '컷', lane: 'video', track, start: cut.seq_in, end: cut.seq_out, tracks,
    toTrack: (to) => {
      if (typeof to !== 'number' || to === track || !new Geometry(doc).free(cut.seq_in, cut.seq_out, id, to)) return null;
      return [moveCut(cut, { track: to, slot: null, seqIn: cut.seq_in }), ...leaveCell(doc, cut, { track: to, seqIn: cut.seq_in, end: cut.seq_out })];
    },
    plan: ({ geo, playhead, room }, { mode, dx, frame, over, shift }) => {
      if (mode === 'move') {
        const row = over ?? track;
        if (typeof row !== 'number' && row !== 'new') return null;
        const found = dragTarget({ geo, cut, dx, frame, over: row, shift, playhead, room: room(cut), roomOf: room });
        const press: Press | null = found.block || !changes(cut, found) ? null : found.swap ? [swapCuts(id, found.swap), {}]
          : [onCut(id, (now, latest) => [moveCut(now, found), ...leaveCell(latest, now, found)]), { merge: `move:${id}` }];
        return { target: place(found.track, found.seqIn, found.end, { fresh: found.fresh, block: found.block, snapFrame: found.snapFrame }), press };
      }
      const found = trimTarget({ geo, cut, edge: mode, frame, playhead, room: room(cut) });
      if (!found) return null;
      const { slot, delta } = found;
      const press: Press | null = slot && cut.slot
        ? [onCut(id, (now, latest) => (now.slot ? [trimSlot(now, slot, (beat) => gridFrame(latest.markers.beat_grid!, beat, latest.sequence.fps), latest.sequence.fps)] : [])), { merge: `trim:${id}` }]
        : delta ? [(base, { amount }) => (amount ? onCut(id, (now) => trimFree(now, mode, amount, base.sequence.fps))(base) : null), { merge: `trim-${mode}:${id}`, amount: delta }] : null;
      return { target: place(track, found.seqIn, found.end, { snapFrame: found.snapFrame }), press };
    },
    nudge: (delta) => {
      const seqIn = cut.seq_in + delta;
      if (seqIn < 0 || !new Geometry(doc).free(seqIn, seqIn + cut.seq_out - cut.seq_in, id, track)) return null;
      return nudged(id, delta, (base, amount) => onCut(id, (now, latest) => {
        const next = { track: now.track ?? 1, slot: null, seqIn: now.seq_in + amount };
        return [moveCut(now, next), ...leaveCell(latest, now, { ...next, end: now.seq_out + amount })];
      })(base));
    },
    remove: onCut(id, (now) => removeItem('cut', now)),
  };
}

const toNewTrack = (id: string, seqIn: number, end: number) => (base: EditDoc): Op[] | null => {
  const clip = base.audio.clips.find((other) => other.id === id);
  if (!clip) return null;
  const track = freeAudioTrackName(audioTrackNames(base));
  return [{ op: 'audio.add_track', args: { track, kind: base.audio.tracks[clip.track]?.kind ?? 'music' } }, updateClip(clip, { track, seq_in: seqIn, seq_out: end })];
};

function clipElement(doc: EditDoc, clip: AudioClip): Element {
  const { id } = clip;
  const tracks = audioTrackNames(doc);
  return {
    id, name: '소리', lane: 'audio', track: clip.track, start: clip.seq_in, end: clip.seq_out, tracks,
    toTrack: (to) => (typeof to === 'string' && to !== clip.track && tracks.includes(to) ? [updateClip(clip, { track: to })] : null),
    plan: ({ geo, playhead, duration }, { mode, dx, over }) => {
      if (mode === 'move') {
        const row = over ?? clip.track;
        const fresh = row === 'new';
        if (!fresh && !tracks.includes(row as string)) return null;
        const { seqIn, end, snapFrame } = Math.abs(dx) > GRAB_PX ? slideTarget(geo, clip, dx, playhead) : { seqIn: clip.seq_in, end: clip.seq_out, snapFrame: null };
        const track = fresh ? freeAudioTrackName(tracks) : row as string;
        const press: Press | null = fresh ? [toNewTrack(id, seqIn, end), {}]
          : track === clip.track && seqIn === clip.seq_in ? null
          : [onClip(id, (now) => updateClip(now, { ...(track !== now.track ? { track } : {}), seq_in: seqIn, seq_out: end })), { merge: `move:${id}` }];
        return { target: place(track, seqIn, end, { fresh, snapFrame }), press };
      }
      const wanted = spanEdgeTarget(geo, clip, mode, dx, playhead);
      const { earliest, latest } = clipLimits(clip, geo.fps, duration(clip.media));
      const seqIn = Math.max(wanted.seqIn, earliest);
      const end = Math.min(wanted.end, latest);
      const snapFrame = seqIn === wanted.seqIn && end === wanted.end ? wanted.snapFrame : null;
      const press: Press | null = seqIn === clip.seq_in && end === clip.seq_out ? null
        : [onClip(id, (now, latestDoc) => (mode === 'in' ? trimClipStart(now, seqIn, latestDoc.sequence.fps) : updateClip(now, { seq_out: end }))), { merge: `trim-${mode}:${id}` }];
      return { target: place(clip.track, seqIn, end, { snapFrame }), press };
    },
    nudge: (delta) => (clip.seq_in + delta < 0 ? null : nudged(id, delta, (base, amount) => onClip(id, (now) => moveClip(now, now.seq_in + amount))(base))),
    remove: onClip(id, removeClip),
  };
}

function cueElement(lang: string, cue: Cue): Element {
  const { id } = cue;
  return {
    ...fixed, id, name: '자막', lane: 'text', track: lang, start: cue.seq_in, end: cue.seq_out,
    plan: ({ geo, playhead }, { mode, dx }) => {
      const { seqIn, end, snapFrame } = mode === 'move' ? slideTarget(geo, cue, dx, playhead) : spanEdgeTarget(geo, cue, mode, dx, playhead);
      const press: Press | null = seqIn === cue.seq_in && end === cue.seq_out ? null : [onText(id, (now) => timeCue(now, seqIn, end)), { merge: `move:${id}` }];
      return { target: place(lang, seqIn, end, { snapFrame }), press };
    },
    nudge: (delta) => (cue.seq_in + delta < 0 ? null : nudged(id, delta, (base, amount) => onText(id, (now) => timeCue(now, now.seq_in + amount, now.seq_out + amount))(base))),
    remove: onText(id, removeCue),
  };
}

function slateElement(doc: EditDoc, slate: Slate): Element {
  const { id } = slate;
  const { from_marker: first, to_marker: last } = slate.slot;
  const geo = new Geometry(doc);
  const shifted = (amount: number) => ({ from_marker: first + amount, to_marker: last + amount });
  return {
    ...fixed, id, name: '슬레이트', lane: 'video', track: 1, start: geo.beatFrame(first), end: geo.beatFrame(last),
    plan: ({ geo: view }, { mode, dx }) => {
      const frames = Math.round(dx / view.pxPerFrame());
      const beatNear = (beat: number) => view.nearestBeat(view.beatFrame(beat) + frames);
      const from = mode === 'out' ? first : mode === 'in' ? Math.min(beatNear(first), last - 1) : beatNear(first);
      const to = mode === 'in' ? last : mode === 'out' ? Math.max(beatNear(last), first + 1) : from + last - first;
      const start = view.beatFrame(from); const end = view.beatFrame(to);
      const open = view.free(start, end, id, 1);
      if (!open && mode !== 'move') return null;
      const press: Press | null = !open || (from === first && to === last) ? null
        : [onSlate(id, (now) => moveSlate(now, { from_marker: from, to_marker: to })), { merge: `${mode === 'move' ? 'move' : `trim-${mode}`}:${id}` }];
      return { target: place(1, start, end, { block: open ? null : 'overlap', snapFrame: mode === 'out' ? end : start }), press };
    },
    nudge: (delta) => {
      const next = shifted(Math.sign(delta));
      if (!geo.grid || next.from_marker < 0 || !geo.free(geo.beatFrame(next.from_marker), geo.beatFrame(next.to_marker), id, 1)) return null;
      return nudged(id, Math.sign(delta), (base, amount) => onSlate(id, (now) => moveSlate(now, { from_marker: now.slot.from_marker + amount, to_marker: now.slot.to_marker + amount }))(base));
    },
    remove: onSlate(id, (now) => removeItem('slate', now)),
  };
}

function cellElement(doc: EditDoc, cell: Cell): Element {
  const { id } = cell;
  const length = cell.seq_out - cell.seq_in;
  const blocked = (seqIn: number) => cellWalls(doc as unknown as Parameters<typeof cellWalls>[0], cell).some((wall) => wall.start < seqIn + length && wall.end > seqIn);
  return {
    ...fixed, id, name: '칸', lane: 'video', track: cell.track, start: cell.seq_in, end: cell.seq_out,
    plan: ({ geo, playhead, room }, { mode, dx }) => {
      const frames = Math.round(dx / geo.pxPerFrame());
      if (mode === 'move') {
        const snapped = snapSpan(Math.max(0, cell.seq_in + frames), length, snapTargets(geo, '', playhead, id), GRAB_PX / geo.pxPerFrame());
        const seqIn = Math.max(0, snapped.start);
        const block = blocked(seqIn) ? 'overlap' : null;
        const press: Press | null = block || seqIn === cell.seq_in ? null : [onCell(id, (now) => resizeCell(now, { seq_in: seqIn, seq_out: seqIn + length })), { merge: `move:${id}` }];
        return { target: place(cell.track, seqIn, seqIn + length, { block, snapFrame: snapped.at }), press };
      }
      const bound = geo.doc.cuts.find((cut) => cut.cell_id === id);
      const found = resizeTarget({ geo, cell, edge: mode, frame: (mode === 'in' ? cell.seq_in : cell.seq_out) + frames, playhead, room: bound ? room(bound) : null });
      const next = { ...(found.seqIn !== cell.seq_in ? { seq_in: found.seqIn } : {}), ...(found.seqOut !== cell.seq_out ? { seq_out: found.seqOut } : {}) };
      const keys = Object.keys(next);
      const press: Press | null = keys.length ? [onCell(id, (now) => resizeCell(now, next)), { merge: `resize-${keys.join('-')}:${id}` }] : null;
      return { target: place(cell.track, found.seqIn, found.seqOut, { snapFrame: found.snapFrame }), press };
    },
    nudge: (delta) => (cell.seq_in + delta < 0 || blocked(cell.seq_in + delta) ? null
      : nudged(id, delta, (base, amount) => onCell(id, (now) => resizeCell(now, { seq_in: now.seq_in + amount, seq_out: now.seq_out + amount }))(base))),
    remove: onCell(id, removeCell),
  };
}

export function elementOf(doc: EditDoc, id: string): Element | null {
  const cut = doc.cuts.find((other) => other.id === id);
  if (cut) return cutElement(doc, cut);
  const clip = doc.audio.clips.find((other) => other.id === id);
  if (clip) return clipElement(doc, clip);
  for (const [lang, cues] of Object.entries(cuesOf(doc) ?? {})) {
    const cue = cues.find((other) => other.id === id);
    if (cue) return cueElement(lang, cue);
  }
  const slate = doc.slates.find((other) => other.id === id);
  if (slate) return slateElement(doc, slate);
  const cell = doc.cells.find((other) => other.id === id);
  return cell ? cellElement(doc, cell) : null;
}

export const dragTo = (env: Env, state: DragState) => elementOf(env.geo.doc, state.id)?.plan(env, state)?.target ?? null;
export const dropPress = (env: Env, state: DragState) => elementOf(env.geo.doc, state.id)?.plan(env, state)?.press ?? null;
export const edgeOwner = (doc: EditDoc, id: string) => doc.cells.find((cell) => cell.id === doc.cuts.find((cut) => cut.id === id)?.cell_id)?.id ?? id;

export function neighborTrack(doc: EditDoc, id: string, direction: Direction): TrackKey | null {
  const element = elementOf(doc, id);
  if (!element?.tracks.length) return null;
  return element.tracks[element.tracks.indexOf(element.track) + (direction === 'up' ? -1 : 1)] ?? null;
}
export const trackMove = (doc: EditDoc, id: string, track: TrackKey) => elementOf(doc, id)?.toTrack(track) ?? null;
export function trackStep(doc: EditDoc, id: string, direction: Direction) {
  const track = neighborTrack(doc, id, direction);
  return track === null ? null : trackMove(doc, id, track);
}

export type Slipper = { eager: boolean; fit: (frames: number) => number; ops: (frames: number) => Op[] };
export function slipperOf(doc: EditDoc, id: string, fps: Rational, duration: number | null): Slipper | null {
  const cut = doc.cuts.find((other) => other.id === id);
  if (cut) {
    const sounds = syncSounds(cut, doc.audio?.clips ?? [], fps);
    return { eager: false, fit: (frames) => slipFit(cut, frames, fps, duration, sounds), ops: (frames) => slipOps(cut, frames, fps, sounds) };
  }
  const clip = doc.audio?.clips.find((other) => other.id === id);
  return clip ? { eager: true, fit: (frames) => clipFit(clip, frames, fps, duration), ops: (frames) => [slipClip(clip, frames, fps)] } : null;
}
export const slipEdit = (id: string, frames: number, fps: Rational, duration: number | null): Edit => (doc) => {
  const slipper = slipperOf(doc, id, fps, duration);
  const count = slipper?.fit(frames);
  return count ? slipper!.ops(count) : null;
};

export function cutEdges(geo: Geometry, cut: Cut, room: number | null) {
  const cell = geo.doc.cells.find((other) => other.id === cut.cell_id);
  const track = cut.track ?? 1;
  const walls = [...geo.lane(track).filter((item) => item.id !== cut.id), ...geo.cellsOn(track).filter((box) => box.id !== cut.cell_id)];
  const longest = room === null ? Infinity : Math.max(cut.seq_out - cut.seq_in, Math.floor(room + 1e-6));
  const head = Math.floor(sec(cut.src_in_t) * geo.fps.num / geo.fps.den / cut.speed + 1e-6);
  const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
  const fit = (edge: 'in' | 'out') => (frame: number) => {
    if (cell) {
      const next = clampCell(geo.doc, cell.id, edge, Math.round(frame));
      return edge === 'in' ? Math.max(next, cell.seq_out - longest) : Math.min(next, cell.seq_in + longest);
    }
    return edge === 'in'
      ? within(frame, Math.max(0, cut.seq_in - head, ...walls.filter((wall) => wall.end <= cut.seq_in).map((wall) => wall.end)), cut.seq_out - 1)
      : within(frame, cut.seq_in + 1, Math.min(cut.seq_in + longest, ...walls.filter((wall) => wall.start >= cut.seq_out).map((wall) => wall.start)));
  };
  const edit = (edge: 'in' | 'out', value: number): Edit => (cell
    ? onCell(cell.id, (now) => resizeCell(now, edge === 'in' ? { seq_in: value } : { seq_out: value }))
    : (base) => onCut(cut.id, (now) => trimFree(now, edge, value - (edge === 'in' ? now.seq_in : now.seq_out), base.sequence.fps))(base));
  return { fit, edit };
}
