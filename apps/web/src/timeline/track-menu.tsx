import { useEffect, useRef, useState } from 'react';
import type { EditDoc, Op, Outcome } from '../doc/types';
import { ChevronIcon, ChevronUpIcon, MusicIcon, VideoIcon } from '../icons';
import { TimelineMenu, type MenuAt, type MenuEntry } from './menus';
import { addAudioTrack, addVideoTrack, moveAudioTrack, moveVideoTrack, type Direction } from './ops';
import { trackRows, type TrackRow } from './track-rows';

export type HeadTrack = { kind: 'video'; track: number } | { kind: 'audio'; track: string };
export type HeadMenuRequest = { head: HeadTrack | null; anchor: HTMLElement; at?: MenuAt };
type FindHead = () => HTMLElement | undefined;

const heads = (kind: HeadTrack['kind']) => [...document.querySelectorAll<HTMLElement>(`.tl-heads .tl-head[data-${kind}]`)];
const headOf = ({ kind, track }: HeadTrack): FindHead => () => heads(kind).find((head) => head.dataset[kind] === String(track));
const addedHead = { video: () => heads('video')[0], audio: () => heads('audio').at(-1) };

type Options = { doc: EditDoc; apply: (ops: Op[]) => Promise<Outcome>; onOpen: () => void };

export function useTrackMenu({ doc, apply, onOpen }: Options) {
  const [menu, setMenu] = useState<(HeadMenuRequest & { key: number }) | null>(null);
  const [focus, setFocus] = useState<{ find: FindHead } | null>(null);
  const opened = useRef(0);
  useEffect(() => {
    if (!focus) return;
    focus.find()?.focus();
    setFocus(null);
  }, [focus, doc]);

  const open = (request: HeadMenuRequest) => { onOpen(); setMenu({ ...request, key: opened.current += 1 }); };
  const close = () => { menu?.anchor.focus({ preventScroll: true }); setMenu(null); };
  const run = (op: Op, find?: FindHead) => async () => {
    close();
    if (await apply([op]) === 'ok' && find) setFocus({ find });
  };

  const add = (kind: HeadTrack['kind'], find?: FindHead): MenuEntry => kind === 'video'
    ? { label: '비디오 트랙 추가', icon: <VideoIcon />, onPick: run(addVideoTrack(), find) }
    : { label: '오디오 트랙 추가', icon: <MusicIcon />, onPick: run(addAudioTrack(), find) };
  const move = (head: HeadTrack, direction: Direction) => head.kind === 'video'
    ? run(moveVideoTrack(head.track, direction), headOf({ kind: 'video', track: head.track + (direction === 'up' ? 1 : -1) }))
    : run(moveAudioTrack(head.track, direction), headOf(head));

  const content = (): { label: string; entries: MenuEntry[] } | null => {
    if (!menu) return null;
    const { head } = menu;
    if (!head) return { label: '트랙 추가', entries: [add('video', addedHead.video), add('audio', addedHead.audio)] };
    const stack = trackRows(doc).filter((row): row is Extract<TrackRow, { kind: 'video' | 'audio' }> => row.kind === head.kind);
    const at = stack.findIndex((row) => row.track === head.track);
    if (at < 0) return null;
    return { label: `${stack[at].label} 트랙 메뉴`, entries: [
      add(head.kind),
      { label: '위로 옮기기', icon: <ChevronUpIcon />, disabled: at === 0, onPick: move(head, 'up') },
      { label: '아래로 옮기기', icon: <ChevronIcon />, disabled: at === stack.length - 1, onPick: move(head, 'down') },
    ] };
  };
  const shown = content();
  const menuNode = menu && shown && <TimelineMenu key={menu.key} label={shown.label} anchor={menu.anchor} at={menu.at} within="window" entries={shown.entries} onClose={close} />;
  return { open, menuNode };
}
