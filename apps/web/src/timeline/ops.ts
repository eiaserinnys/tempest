import { addT, frameT, fromSec, sec, subT } from '../doc/time';
import type { Cut, Op, Rational, Scene, Slot } from '../doc/types';
import type { Geometry } from './layout';

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
const edit = (op: string, target: { id: string; rev: number }, args: Record<string, unknown> = {}): Op => ({ op, target_id: target.id, expected_rev: target.rev, args });

export function dropScene(sceneId: string, slot: Slot | null, seqIn: number | null): { id: string; ops: Op[] } {
  const id = newId('c');
  return { id, ops: [{ op: 'cut.add_from_scene', args: { id, scene_id: sceneId, ...(slot ? { slot } : { seq_in: seqIn ?? undefined }) } }] };
}

export const sceneFrames = (scene: Scene, fps: Rational, duration: number | null) =>
  Math.round((Math.min(sec(scene.out_t), duration ?? Infinity) - sec(scene.in_t)) * (fps.num / fps.den));

function addAt(geo: Geometry, scene: Scene, start: number, track: number, push: boolean, duration: number | null): { id: string; ops: Op[] } {
  const id = newId('c');
  const outT = duration !== null && sec(scene.out_t) > duration ? fromSec(duration) : scene.out_t;
  const add: Op = track === 1
    ? { op: 'cut.add_from_scene', args: { id, scene_id: scene.id, seq_in: start } }
    : { op: 'cut.add', args: { id, media: scene.media, scene: scene.id, src_in_t: scene.in_t, src_out_t: outT, seq_in: start, track } };
  const ripple: Op = { op: 'cut.ripple', args: { from_frame: start, delta: sceneFrames(scene, geo.fps, duration) } };
  return { id, ops: push ? [ripple, add] : [add] };
}

export function insertScene(geo: Geometry, anchor: Cut | null, scene: Scene, duration: number | null): { id: string; ops: Op[] } {
  if (anchor && !geo.grid) return addAt(geo, scene, anchor.seq_out, anchor.track ?? 1, true, duration);
  const bar = anchor ? geo.bars.find((b) => b.empty && b.start >= anchor.seq_out && b.start < geo.end()) : geo.firstEmpty();
  return dropScene(scene.id, bar?.slot ?? null, bar ? null : geo.end());
}

export function dropPlan(geo: Geometry, frame: number, length: number): { start: number; push: boolean } {
  const hit = geo.lane(1).find((item) => item.start < frame && frame < item.end);
  const start = hit ? (frame - hit.start < hit.end - frame ? hit.start : hit.end) : frame;
  return { start, push: !geo.free(start, start + length) };
}

export function dropAt(geo: Geometry, frame: number, scene: Scene, duration: number | null) {
  const { start, push } = dropPlan(geo, frame, sceneFrames(scene, geo.fps, duration));
  return addAt(geo, scene, start, 1, push, duration);
}

export function replaceCut(cut: Cut, change: { slot?: Slot | null; seq_in?: number; src_in_t?: Rational; src_out_t?: Rational }): { id: string; ops: Op[] } {
  const id = newId('c');
  const slot = change.slot === undefined ? cut.slot : change.slot;
  const args: Record<string, unknown> = {
    id, media: cut.media, src_in_t: change.src_in_t ?? cut.src_in_t, src_out_t: change.src_out_t ?? cut.src_out_t, speed: cut.speed, origin: cut.origin, track: cut.track,
    ...(cut.scene ? { scene: cut.scene } : {}), ...(slot ? { slot } : { seq_in: change.seq_in ?? cut.seq_in }),
  };
  return { id, ops: [edit('cut.remove', cut), { op: 'cut.add', args }] };
}

export function trimSlot(cut: Cut, slot: Slot, frames: (beat: number) => number, fps: Rational) {
  const shift = frames(slot.from_marker) - frames(cut.slot!.from_marker);
  const srcIn = shift >= 0 ? addT(cut.src_in_t, frameT(shift, fps, cut.speed)) : subT(cut.src_in_t, frameT(-shift, fps, cut.speed));
  return replaceCut(cut, { slot, src_in_t: srcIn });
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
export const removeItem = (kind: 'cut' | 'slate', target: { id: string; rev: number }): Op => edit(kind === 'cut' ? 'cut.remove' : 'slate.remove', target);
export const addSlate = (slot: Slot, langs: string[]): { id: string; ops: Op[] } => {
  const id = newId('sl');
  return { id, ops: [{ op: 'slate.add', args: { id, bg: 'black', slot, text: Object.fromEntries(langs.map((lang) => [lang, lang === 'EN' ? 'COMING SOON' : ''])) } }] };
};
export const updateSlate = (target: { id: string; rev: number }, text: Record<string, string>): Op => edit('slate.update', target, { text });
