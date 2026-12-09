import type { EditDoc } from '../doc/types';
import { ChevronIcon, ChevronUpIcon, TrashIcon } from '../icons';
import { neighborTrack, trackMove, type Direction, type TrackKey } from './element-kinds';
import type { MenuEntry } from './menus';

export type ElementActions = { moveToTrack: (id: string, track: TrackKey) => void; removeElement: (id: string) => void };

const STEPS: { direction: Direction; label: string; icon: typeof ChevronIcon }[] = [
  { direction: 'up', label: '위 트랙으로', icon: ChevronUpIcon },
  { direction: 'down', label: '아래 트랙으로', icon: ChevronIcon },
];

export function elementEntries(doc: EditDoc, id: string, { moveToTrack, removeElement }: ElementActions, close: () => void): MenuEntry[] {
  const steps = STEPS.flatMap(({ direction, label, icon: Icon }) => {
    const track = neighborTrack(doc, id, direction);
    return track === null ? [] : [{ label, icon: <Icon />, disabled: !trackMove(doc, id, track), onPick: () => { close(); moveToTrack(id, track); } }];
  });
  return [...steps, { label: '지우기', icon: <TrashIcon />, onPick: () => { close(); removeElement(id); } }];
}
