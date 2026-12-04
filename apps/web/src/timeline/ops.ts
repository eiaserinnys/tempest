import { addT, frameT, subT } from '../doc/time';
import type { Cut, Op, Rational, Slot } from '../doc/types';

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
const edit = (op: string, target: { id: string; rev: number }, args: Record<string, unknown> = {}): Op => ({ op, target_id: target.id, expected_rev: target.rev, args });

export function dropScene(sceneId: string, slot: Slot | null, seqIn: number | null): { id: string; ops: Op[] } {
  const id = newId('c');
  return { id, ops: [{ op: 'cut.add_from_scene', args: { id, scene_id: sceneId, ...(slot ? { slot } : { seq_in: seqIn ?? undefined }) } }] };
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
