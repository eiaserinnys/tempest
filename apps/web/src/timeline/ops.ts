import { checkRange } from '../../../../packages/edit-doc/src/range';
import type { LibraryItem } from '../api';
import { addT, frameT, fromSec, probeOf, rat, sec, subT } from '../doc/time';
import type { AudioClip, Cell, Cut, CutAudio, EditDoc, Op, Rational, Scene, Slot } from '../doc/types';
import { cuesOf, type Cue } from '../shorts/local-ops';
import { fpsValue, type Bar, type Geometry } from './layout';

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
const edit = (op: string, target: { id: string; rev: number }, args: Record<string, unknown> = {}): Op => ({ op, target_id: target.id, expected_rev: target.rev, args });

export type Piece = { media: string; scene: string | null; in_t: Rational; out_t: Rational };
export const SHORT = 'short';
export type Placement = { id: string; ops: Op[] } | typeof SHORT;
export type Spot = Pick<Bar, 'slot' | 'start' | 'end'> | Cell;

export const scenePiece = (scene: Scene): Piece => ({ media: scene.media, scene: scene.id, in_t: scene.in_t, out_t: scene.out_t });
export const filePiece = (media: string, duration: number): Piece => ({ media, scene: null, in_t: rat(0), out_t: rat(Math.floor(duration * 1_000_000), 1_000_000) });

export function choicePiece(file: LibraryItem, scenes: Scene[], picked: string | null): Piece | null {
  if (picked !== null) { const scene = scenes.find((s) => s.id === picked); return scene ? scenePiece(scene) : null; }
  const duration = probeOf(file.probe)?.duration ?? 0;
  return duration > 0 ? filePiece(file.id, duration) : null;
}

export const pieceFrames = (piece: Piece, fps: Rational, duration: number | null) =>
  Math.round((Math.min(sec(piece.out_t), duration ?? Infinity) - sec(piece.in_t)) * (fps.num / fps.den));

export function dropPiece(geo: Geometry, piece: Piece, spot: Spot | null, duration: number | null = null): Placement {
  const id = newId('c');
  const cell = spot && 'seq_in' in spot ? spot : null;
  const bar = spot && 'slot' in spot ? spot : null;
  const place = cell ? { cell_id: cell.id } : bar ? { slot: bar.slot } : { seq_in: geo.end() };
  const frames = cell ? cell.seq_out - cell.seq_in : bar ? bar.end - bar.start : 0;
  const covers = (seconds: number) => seconds >= frames / fpsValue(geo.fps) - 1e-9;
  if (piece.scene) {
    if (cell && duration !== null && !covers(duration - sec(piece.in_t))) return SHORT;
    return { id, ops: [{ op: 'cut.add_from_scene', args: { id, scene_id: piece.scene, ...place } }] };
  }
  if (spot && !covers(sec(piece.out_t) - sec(piece.in_t))) return SHORT;
  return { id, ops: [{ op: 'cut.add', args: { id, media: piece.media, src_in_t: piece.in_t, src_out_t: piece.out_t, ...place } }] };
}

function addAt(geo: Geometry, piece: Piece, start: number, track: number, push: boolean, duration: number | null): { id: string; ops: Op[] } {
  const id = newId('c');
  const outT = duration !== null && sec(piece.out_t) > duration ? fromSec(duration) : piece.out_t;
  const add: Op = piece.scene && track === 1
    ? { op: 'cut.add_from_scene', args: { id, scene_id: piece.scene, seq_in: start } }
    : { op: 'cut.add', args: { id, media: piece.media, ...(piece.scene ? { scene: piece.scene } : {}), src_in_t: piece.in_t, src_out_t: outT, seq_in: start, track } };
  const ripple: Op = { op: 'cut.ripple', args: { from_frame: start, delta: pieceFrames(piece, geo.fps, duration) } };
  return { id, ops: push ? [ripple, add] : [add] };
}

export function insertPiece(geo: Geometry, anchor: Cut | null, piece: Piece, duration: number | null): Placement {
  const from = anchor?.seq_out ?? 0;
  const lane = geo.grid ? 1 : anchor?.track ?? 1;
  if (anchor && !geo.grid && geo.cellsOn(lane).every((box) => box.end <= from)) return addAt(geo, piece, from, lane, true, duration);
  const bar = anchor ? geo.bars.find((b) => b.empty && b.start >= from) : geo.firstEmpty();
  const box = geo.cellsOn(lane).find((c) => c.empty && !c.bound && c.start >= from);
  return dropPiece(geo, piece, box && (!bar || box.start < bar.start) ? box.cell : bar ?? null, duration);
}

export const SOURCE_SOUND: CutAudio = { level_db: 0 };
export const decibel = (value: number) => Math.min(12, Math.max(-60, Math.round(value * 10) / 10));

export const withAudio = (ops: Op[], id: string, audio: CutAudio | null): Op[] =>
  audio ? ops.map((op) => (op.args?.id === id ? { ...op, args: { ...op.args, audio } } : op)) : ops;
export const withSound = (placed: Placement, sound: boolean): Placement =>
  placed === SHORT ? placed : { id: placed.id, ops: withAudio(placed.ops, placed.id, sound ? SOURCE_SOUND : null) };

export function dropPlan(geo: Geometry, frame: number, length: number): { start: number; push: boolean } {
  const hit = geo.lane(1).find((item) => item.start < frame && frame < item.end);
  const start = hit ? (frame - hit.start < hit.end - frame ? hit.start : hit.end) : frame;
  return { start, push: !geo.free(start, start + length) };
}

export function dropAt(geo: Geometry, frame: number, piece: Piece, duration: number | null) {
  const { start, push } = dropPlan(geo, frame, pieceFrames(piece, geo.fps, duration));
  return addAt(geo, piece, start, 1, push, duration);
}

export function moveCut(cut: Cut, target: { track: number; slot: Slot | null; seqIn: number; cellId?: string | null }): Op {
  const place = target.cellId ? { cell_id: target.cellId } : target.slot ? { slot: target.slot } : { seq_in: target.seqIn };
  return edit('cut.move', cut, { ...(target.track !== (cut.track ?? 1) ? { track: target.track } : {}), ...place });
}

export function leaveCell(doc: EditDoc, cut: Cut, target: { track: number; seqIn: number; end: number }): Op[] {
  const own = doc.cells.find((cell) => cell.id === cut.cell_id);
  if (!own || own.track !== target.track || target.end <= own.seq_in || target.seqIn >= own.seq_out) return [];
  return target.seqIn === own.seq_in && target.end === own.seq_out ? [] : [edit('cell.remove', own)];
}

export type Direction = 'up' | 'down';
export const addVideoTrack = (): Op => ({ op: 'track.add_video', args: {} });
export const moveVideoTrack = (track: number, direction: Direction): Op => ({ op: 'track.move_video', args: { track, direction } });
export const removeVideoTrack = (track: number): Op => ({ op: 'track.remove_video', args: { track } });
export const addAudioTrack = (): Op => ({ op: 'audio.add_track', args: {} });
export const moveAudioTrack = (track: string, direction: Direction): Op => ({ op: 'audio.move_track', args: { track, direction } });
export const removeAudioTrack = (name: string): Op => ({ op: 'audio.remove_track', args: { name } });

export const addCell = (track: number, bounds: { seq_in: number; seq_out: number }): { id: string; ops: Op[] } => {
  const id = newId('cl');
  return { id, ops: [{ op: 'cell.add', args: { id, track, ...bounds } }] };
};
export const resizeCell = (cell: Cell, next: { seq_in?: number; seq_out?: number }): Op => edit('cell.resize', cell, next);
export const splitCell = (cell: Cell, parts: 2 | 3 | 4): Op => edit('cell.split', cell, { parts });
export const removeCell = (cell: Cell): Op => edit('cell.remove', cell);
export const mergeCells = (cells: Cell[], drop: boolean): Op => ({ op: 'cell.merge', args: { cell_ids: cells.map((cell) => cell.id), ...(drop ? { drop_items: true } : {}) } });
export const fillBeat = (toFrame: number): Op => ({ op: 'cell.fill_beat', args: { track: 1, from_frame: 0, to_frame: toFrame } });

export function trimSlot(cut: Cut, slot: Slot, frames: (beat: number) => number, fps: Rational): Op {
  const shift = frames(slot.from_marker) - frames(cut.slot!.from_marker);
  const srcIn = shift >= 0 ? addT(cut.src_in_t, frameT(shift, fps, cut.speed)) : subT(cut.src_in_t, frameT(-shift, fps, cut.speed));
  return edit('cut.trim', cut, { slot, src_in_t: srcIn });
}

export function trimFree(cut: Cut, edge: 'in' | 'out', delta: number, fps: Rational): Op[] {
  const t = frameT(Math.abs(delta), fps, cut.speed);
  const move = (value: Rational) => (delta >= 0 ? addT(value, t) : subT(value, t));
  return [edit('cut.trim', cut, edge === 'in' ? { src_in_t: move(cut.src_in_t) } : { src_out_t: move(cut.src_out_t) }), ...(edge === 'in' ? [edit('cut.move', cut, { seq_in: cut.seq_in + delta })] : [])];
}

export function slipDelta(cut: Pick<Cut, 'speed'>, frames: number, fps: Rational): Rational {
  const size = frameT(Math.abs(frames), fps, cut.speed);
  return { num: Math.sign(frames) * size.num, den: size.den };
}
export const slip = (cut: Cut, frames: number, fps: Rational): Op => edit('cut.slip', cut, { delta_t: slipDelta(cut, frames, fps) });
export function slipFit(cut: Cut, frames: number, fps: Rational, duration: number | null, sounds: AudioClip[] = []): number {
  const source = { media: () => ({ duration }), scene: () => undefined, music: () => undefined };
  const frameSeconds = fps.den / fps.num;
  const fits = (count: number) => {
    const delta = slipDelta(cut, count, fps);
    try { checkRange(source, cut.media, addT(cut.src_in_t, delta), addT(cut.src_out_t, delta)); } catch { return false; }
    return sounds.every((clip) => {
      const from = addT(clip.src_in_t, delta);
      const end = sec(from) + (clip.seq_out - clip.seq_in) * frameSeconds * clip.atempo;
      return from.num >= 0 && (count < 0 || duration === null || end <= duration + frameSeconds);
    });
  };
  const direction = Math.sign(frames);
  let size = 0; let beyond = Math.abs(frames);
  while (size < beyond) {
    const middle = Math.ceil((size + beyond) / 2);
    if (fits(direction * middle)) size = middle; else beyond = middle - 1;
  }
  return size && direction * size;
}
export const setDissolve = (cut: Cut, args: { dissolve_in: number } | { dissolve_out: number }): Op => edit('cut.set_dissolve', cut, args);
export const setOpacity = (cut: Cut, opacity: number): Op => edit('cut.set_opacity', cut, { opacity });
export const setMotion = (cut: Cut, args: { scale: number } | { pos: [number, number] }): Op => edit('cut.set_motion', cut, args);
export const setSpeed = (cut: Cut, speed: number): Op => edit('cut.set_speed', cut, { speed });
export const setAudio = (cut: Cut, audio: CutAudio | null): Op => edit('cut.set_audio', cut, { audio });
export type ClipPatch = Partial<Pick<AudioClip, 'seq_in' | 'seq_out' | 'src_in_t' | 'fade_in' | 'fade_out' | 'level_db' | 'target_lufs' | 'media' | 'track'>>;
export const updateClip = (clip: AudioClip, patch: ClipPatch): Op => edit('audio.update_clip', clip, patch);
export const removeClip = (clip: AudioClip): Op => edit('audio.remove_clip', clip);
export const moveClip = (clip: AudioClip, seqIn: number): Op => updateClip(clip, { seq_in: seqIn, seq_out: seqIn + clip.seq_out - clip.seq_in });
export function trimClipStart(clip: AudioClip, seqIn: number, fps: Rational): Op {
  const from = addT(clip.src_in_t, frameT(seqIn - clip.seq_in, fps, clip.atempo));
  return updateClip(clip, { seq_in: seqIn, src_in_t: sec(from) < 0 ? rat(0) : from });
}
export function clipLimits(clip: AudioClip, fps: Rational, duration: number | null) {
  const framesIn = (seconds: number) => Math.floor(seconds * fpsValue(fps) / clip.atempo + 1e-6);
  const earliest = Math.max(0, clip.seq_in - framesIn(sec(clip.src_in_t)));
  const latest = duration === null ? Infinity : Math.max(clip.seq_out, clip.seq_in + framesIn(duration - sec(clip.src_in_t)));
  return { earliest, latest };
}
export function clipFit(clip: AudioClip, frames: number, fps: Rational, duration: number | null) {
  const framesIn = (seconds: number) => Math.floor(seconds * fpsValue(fps) / clip.atempo + 1e-6);
  const forward = duration === null ? Infinity : Math.max(0, framesIn(duration - sec(clip.src_in_t)) - (clip.seq_out - clip.seq_in));
  return Math.min(forward, Math.max(-framesIn(sec(clip.src_in_t)), frames));
}
export const slipClip = (clip: AudioClip, frames: number, fps: Rational): Op => updateClip(clip, { src_in_t: addT(clip.src_in_t, slipDelta({ speed: clip.atempo }, frames, fps)) });
export const removeCue = (cue: Cue): Op => edit('text.remove', cue);
export const timeCue = (cue: Cue, seqIn: number, seqOut: number): Op => edit('text.update', cue, { seq_in: seqIn, seq_out: seqOut });
export const songFrames = (duration: number, fps: Rational) => Math.max(1, Math.round(duration * fpsValue(fps)));
export function addClip(track: string, media: string, start: number, frames: number): { id: string; ops: Op[] } {
  const id = newId('a');
  return { id, ops: [{ op: 'audio.add_clip', args: { id, track, media, seq_in: start, seq_out: start + frames } }] };
}
function onTarget<T extends { id: string }>(list: (doc: EditDoc) => T[]) {
  return (id: string, build: (target: T, doc: EditDoc) => Op | Op[]) => (doc: EditDoc) => {
    const target = list(doc).find((other) => other.id === id);
    return target ? [build(target, doc)].flat() : null;
  };
}
export const onCut = onTarget((doc) => doc.cuts);
export const onClip = onTarget((doc) => doc.audio.clips);
export const onText = onTarget((doc) => Object.values(cuesOf(doc)).flat());
export const onCell = onTarget((doc) => doc.cells);
export const onSlate = onTarget((doc) => doc.slates);
export const removeItem = (kind: 'cut' | 'slate', target: { id: string; rev: number }): Op => edit(kind === 'cut' ? 'cut.remove' : 'slate.remove', target);
export const addSlate = (slot: Slot, langs: string[]): { id: string; ops: Op[] } => {
  const id = newId('sl');
  return { id, ops: [{ op: 'slate.add', args: { id, bg: 'black', slot, text: Object.fromEntries(langs.map((lang) => [lang, lang === 'EN' ? 'COMING SOON' : ''])) } }] };
};
export const moveSlate = (target: { id: string; rev: number }, slot: Slot): Op => edit('slate.update', target, { slot });
export const updateSlate = (target: { id: string; rev: number }, text: Record<string, string>): Op => edit('slate.update', target, { text });
