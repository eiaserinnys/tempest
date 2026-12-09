import type { EditDoc } from '../doc/types';
import { ChevronIcon, ChevronUpIcon, TrashIcon } from '../icons';
import { elementOf, neighborTrack, trackMove, type Direction, type TrackKey } from './element-kinds';
import type { MenuEntry } from './menus';

export type ElementActions = { moveToTrack: (id: string, track: TrackKey) => void; removeElement: (id: string) => void };

const STEPS: { direction: Direction; label: string; icon: typeof ChevronIcon }[] = [
  { direction: 'up', label: '위 트랙으로', icon: ChevronUpIcon },
  { direction: 'down', label: '아래 트랙으로', icon: ChevronIcon },
];

export function elementEntries(doc: EditDoc, id: string, { moveToTrack, removeElement }: ElementActions, close: () => void, removeLabel = '지우기'): MenuEntry[] {
  const steps = elementOf(doc, id)?.tracks.length ? STEPS.map(({ direction, label, icon: Icon }) => {
    const track = neighborTrack(doc, id, direction);
    return { label, icon: <Icon />, disabled: track === null || !trackMove(doc, id, track), onPick: () => { close(); if (track !== null) moveToTrack(id, track); } };
  }) : [];
  return [...steps, { label: removeLabel, icon: <TrashIcon />, onPick: () => { close(); removeElement(id); } }];
}
