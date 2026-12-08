import { sec } from '../doc/time';
import type { AudioClip, Cut, CutAudio, EditDoc, Op } from '../doc/types';
import { fpsValue, trackKind, type Geometry } from './layout';
import { dropPiece, moveCut, onCut, removeClip, removeItem, SHORT, SOURCE_SOUND, withAudio, type Piece, type Spot } from './ops';
import { syncSounds } from './sync-sound';

export function dockOf(geo: Geometry, cut: Cut): Spot | null {
  const cell = geo.doc.cells.find((other) => other.id === cut.cell_id);
  if (cell) return cell;
  return trackKind(geo.grid, cut.track ?? 1) === 'beat' && cut.slot ? { slot: cut.slot, start: cut.seq_in, end: cut.seq_out } : null;
}

const inherited = (old: Cut, id: string): Op[] => [
  ...(old.dissolve_in || old.dissolve_out ? [{ op: 'cut.set_dissolve', target_id: id, args: { dissolve_in: old.dissolve_in, dissolve_out: old.dissolve_out } }] : []),
  ...(old.opacity !== 1 ? [{ op: 'cut.set_opacity', target_id: id, args: { opacity: old.opacity } }] : []),
];

function inheritedSound(old: Cut, linked: AudioClip[], sound: boolean, oldSound: boolean): CutAudio | null {
  if (!sound) return null;
  if (old.audio) return { level_db: old.audio.level_db };
  const [longest] = linked;
  if (longest) return longest.muted ? null : { level_db: longest.level_db ?? 0 };
  return oldSound ? null : SOURCE_SOUND;
}

function ownedAlone(doc: EditDoc, old: Cut, linked: AudioClip[]) {
  const shared = new Set(doc.cuts.filter((other) => other.id !== old.id).flatMap((other) => syncSounds(other, doc.audio.clips, doc.sequence.fps)));
  return linked.filter((clip) => !shared.has(clip) && doc.audio.tracks[clip.track]?.kind !== 'music');
}

export function replaceCut(geo: Geometry, cut: Cut, piece: Piece, duration: number | null, sound: boolean, oldSound: boolean) {
  if (duration !== null && duration - sec(piece.in_t) < (cut.seq_out - cut.seq_in) / fpsValue(geo.fps) - 1e-9) return SHORT;
  const placed = dropPiece(geo, piece, dockOf(geo, cut)!, duration);
  if (placed === SHORT) return SHORT;
  const edit = onCut(cut.id, (old, doc) => {
    const linked = syncSounds(old, doc.audio.clips, doc.sequence.fps);
    return [
      removeItem('cut', old),
      ...ownedAlone(doc, old, linked).map(removeClip),
      ...withAudio(placed.ops, placed.id, inheritedSound(old, linked, sound, oldSound)),
      ...inherited(old, placed.id),
    ];
  });
  return { id: placed.id, edit };
}

const toCell = (cut: Cut, from: Cut) => moveCut(cut, { track: from.track, slot: null, seqIn: from.seq_in, cellId: from.cell_id });
const toSlot = (cut: Cut, from: Cut) => moveCut(cut, { track: from.track, slot: from.slot, seqIn: from.seq_in });
const unbind = (cut: Cut) => moveCut(cut, { track: cut.track, slot: null, seqIn: cut.seq_in + 1 });

export const swapCuts = (id: string, otherId: string) => (doc: EditDoc): Op[] | null => {
  const cut = doc.cuts.find((other) => other.id === id);
  const mate = doc.cuts.find((other) => other.id === otherId);
  if (!cut || !mate) return null;
  if (cut.cell_id && mate.cell_id) return [unbind(mate), toCell(cut, mate), toCell(mate, cut)];
  return cut.slot && mate.slot ? [toSlot(cut, mate), toSlot(mate, cut)] : null;
};
