import type { LibraryItem } from '../api';
import { addT, frameT, fromSec, probeOf, rat, sec, subT } from '../doc/time';
import type { AudioClip, Cut, CutAudio, Op, Rational, Scene, Slot } from '../doc/types';
import { fpsValue, type Bar, type Geometry } from './layout';

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
const edit = (op: string, target: { id: string; rev: number }, args: Record<string, unknown> = {}): Op => ({ op, target_id: target.id, expected_rev: target.rev, args });

export type Piece = { media: string; scene: string | null; in_t: Rational; out_t: Rational };
export const SHORT = 'short';
export type Placement = { id: string; ops: Op[] } | typeof SHORT;

export const scenePiece = (scene: Scene): Piece => ({ media: scene.media, scene: scene.id, in_t: scene.in_t, out_t: scene.out_t });
export const filePiece = (media: string, duration: number): Piece => ({ media, scene: null, in_t: rat(0), out_t: rat(Math.floor(duration * 1_000_000), 1_000_000) });

export function choicePiece(file: LibraryItem, scenes: Scene[], picked: string | null): Piece | null {
  if (picked !== null) { const scene = scenes.find((s) => s.id === picked); return scene ? scenePiece(scene) : null; }
  const duration = probeOf(file.probe)?.duration ?? 0;
  return duration > 0 ? filePiece(file.id, duration) : null;
}

export const pieceFrames = (piece: Piece, fps: Rational, duration: number | null) =>
  Math.round((Math.min(sec(piece.out_t), duration ?? Infinity) - sec(piece.in_t)) * (fps.num / fps.den));

export function dropPiece(geo: Geometry, piece: Piece, bar: Bar | null): Placement {
  const id = newId('c');
  const place = bar ? { slot: bar.slot } : { seq_in: geo.end() };
  if (piece.scene) return { id, ops: [{ op: 'cut.add_from_scene', args: { id, scene_id: piece.scene, ...place } }] };
  if (bar && sec(piece.out_t) - sec(piece.in_t) < (bar.end - bar.start) / fpsValue(geo.fps) - 1e-9) return SHORT;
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
  if (anchor && !geo.grid) return addAt(geo, piece, anchor.seq_out, anchor.track ?? 1, true, duration);
  const bar = anchor ? geo.bars.find((b) => b.empty && b.start >= anchor.seq_out) : geo.firstEmpty();
  return dropPiece(geo, piece, bar ?? null);
}

export const SOURCE_SOUND: CutAudio = { level_db: 0 };

export function withSound(placed: Placement, sound: boolean): Placement {
  if (placed === SHORT || !sound) return placed;
  return { id: placed.id, ops: placed.ops.map((op) => (op.args?.id === placed.id ? { ...op, args: { ...op.args, audio: SOURCE_SOUND } } : op)) };
}

export function dropPlan(geo: Geometry, frame: number, length: number): { start: number; push: boolean } {
  const hit = geo.lane(1).find((item) => item.start < frame && frame < item.end);
  const start = hit ? (frame - hit.start < hit.end - frame ? hit.start : hit.end) : frame;
  return { start, push: !geo.free(start, start + length) };
}

export function dropAt(geo: Geometry, frame: number, piece: Piece, duration: number | null) {
  const { start, push } = dropPlan(geo, frame, pieceFrames(piece, geo.fps, duration));
  return addAt(geo, piece, start, 1, push, duration);
}

export function moveCut(cut: Cut, target: { track: number; slot: Slot | null; seqIn: number }): Op {
  return edit('cut.move', cut, { ...(target.track !== (cut.track ?? 1) ? { track: target.track } : {}), ...(target.slot ? { slot: target.slot } : { seq_in: target.seqIn }) });
}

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

export function slip(cut: Cut, frames: number, fps: Rational): Op {
  const size = frameT(Math.abs(frames), fps, cut.speed);
  return edit('cut.slip', cut, { delta_t: { num: Math.sign(frames) * size.num, den: size.den } });
}
export const setDissolve = (cut: Cut, args: { dissolve_in: number } | { dissolve_out: number }): Op => edit('cut.set_dissolve', cut, args);
export const setOpacity = (cut: Cut, opacity: number): Op => edit('cut.set_opacity', cut, { opacity });
export const setMotion = (cut: Cut, args: { scale: number } | { pos: [number, number] }): Op => edit('cut.set_motion', cut, args);
export const setSpeed = (cut: Cut, speed: number): Op => edit('cut.set_speed', cut, { speed });
export const setAudio = (cut: Cut, audio: CutAudio | null): Op => edit('cut.set_audio', cut, { audio });
export type ClipPatch = Partial<Pick<AudioClip, 'seq_in' | 'seq_out' | 'src_in_t' | 'fade_in' | 'fade_out' | 'level_db' | 'media'>>;
export const updateClip = (clip: AudioClip, patch: ClipPatch): Op => edit('audio.update_clip', clip, patch);
export const removeClip = (clip: AudioClip): Op => edit('audio.remove_clip', clip);
export const moveClip = (clip: AudioClip, seqIn: number): Op => updateClip(clip, { seq_in: seqIn, seq_out: seqIn + clip.seq_out - clip.seq_in });
export function trimClipStart(clip: AudioClip, seqIn: number, fps: Rational): Op {
  const from = addT(clip.src_in_t, frameT(seqIn - clip.seq_in, fps, clip.atempo));
  return updateClip(clip, { seq_in: seqIn, src_in_t: sec(from) < 0 ? rat(0) : from });
}
export const songFrames = (duration: number, fps: Rational) => Math.max(1, Math.round(duration * fpsValue(fps)));
export function addClip(track: string, media: string, start: number, frames: number): { id: string; ops: Op[] } {
  const id = newId('a');
  return { id, ops: [{ op: 'audio.add_clip', args: { id, track, media, seq_in: start, seq_out: start + frames } }] };
}
export const removeItem = (kind: 'cut' | 'slate', target: { id: string; rev: number }): Op => edit(kind === 'cut' ? 'cut.remove' : 'slate.remove', target);
export const addSlate = (slot: Slot, langs: string[]): { id: string; ops: Op[] } => {
  const id = newId('sl');
  return { id, ops: [{ op: 'slate.add', args: { id, bg: 'black', slot, text: Object.fromEntries(langs.map((lang) => [lang, lang === 'EN' ? 'COMING SOON' : ''])) } }] };
};
export const updateSlate = (target: { id: string; rev: number }, text: Record<string, string>): Op => edit('slate.update', target, { text });
