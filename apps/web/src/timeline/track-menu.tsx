import { useRef, useState } from 'react';
import type { EditDoc, Op, Outcome } from '../doc/types';
import { ChevronIcon, ChevronUpIcon, MusicIcon, TrashIcon, VideoIcon } from '../icons';
import { Modal } from '../ui/modal';
import { useEditFocus, type Find } from './edit-focus';
import { TimelineMenu, type MenuAt, type MenuEntry } from './menus';
import { addAudioTrack, addVideoTrack, moveAudioTrack, moveVideoTrack, removeAudioTrack, removeVideoTrack, type Direction } from './ops';
import { trackRows, type TrackRow } from './track-rows';

export type HeadTrack = { kind: 'video'; track: number } | { kind: 'audio'; track: string };
export type HeadMenuRequest = { head: HeadTrack | null; anchor: HTMLElement; at?: MenuAt };

type Removal = { op: Op; label: string; count: number; next: Find | null; back: Find };

const heads = (kind: HeadTrack['kind']) => [...document.querySelectorAll<HTMLElement>(`.tl-heads .tl-head[data-${kind}]`)];
const headOf = ({ kind, track }: HeadTrack): Find => () => heads(kind).find((head) => head.dataset[kind] === String(track));
const addedHead = { video: () => heads('video')[0], audio: () => heads('audio').at(-1) };

type Options = { doc: EditDoc; apply: (ops: Op[]) => Promise<Outcome>; onOpen: () => void };

export function useTrackMenu({ doc, apply, onOpen }: Options) {
  const [menu, setMenu] = useState<(HeadMenuRequest & { key: number }) | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const opened = useRef(0);
  const focus = useEditFocus(doc);

  const open = (request: HeadMenuRequest) => { onOpen(); setMenu({ ...request, key: opened.current += 1 }); };
  const close = () => { menu?.anchor.focus({ preventScroll: true }); setMenu(null); };
  const run = (op: Op, to?: Find, back?: Find) => () => {
    close();
    const saved = apply([op]);
    if (to) focus(to, saved, back);
  };

  const add = (kind: HeadTrack['kind'], find?: Find): MenuEntry => kind === 'video'
    ? { label: '비디오 트랙 추가', icon: <VideoIcon />, onPick: run(addVideoTrack(), find) }
    : { label: '오디오 트랙 추가', icon: <MusicIcon />, onPick: run(addAudioTrack(), find) };
  const move = (head: HeadTrack, direction: Direction) => head.kind === 'video'
    ? run(moveVideoTrack(head.track, direction), headOf({ kind: 'video', track: head.track + (direction === 'up' ? 1 : -1) }), headOf(head))
    : run(moveAudioTrack(head.track, direction), headOf(head), headOf(head));

  const content = (): { label: string; entries: MenuEntry[] } | null => {
    if (!menu) return null;
    const { head } = menu;
    if (!head) return { label: '트랙 추가', entries: [add('video', addedHead.video), add('audio', addedHead.audio)] };
    const stack = trackRows(doc).filter((row): row is Extract<TrackRow, { kind: 'video' | 'audio' }> => row.kind === head.kind);
    const at = stack.findIndex((row) => row.track === head.track);
    if (at < 0) return null;
    const row = stack[at];
    const count = row.kind === 'video'
      ? doc.cuts.filter((item) => (item.track ?? 1) === row.track).length + doc.cells.filter((item) => item.track === row.track).length + (row.track === 1 ? doc.slates.length : 0)
      : doc.audio.clips.filter((clip) => clip.track === row.track).length;
    const below = stack[at + 1] ?? stack[at - 1];
    const to = below ? headOf(row.kind === 'video' && below.kind === 'video' && below.track > row.track
      ? { kind: 'video' as const, track: below.track - 1 }
      : below) : null;
    const erase = () => {
      const op = row.kind === 'video' ? removeVideoTrack(row.track) : removeAudioTrack(row.track);
      const back = headOf(head);
      close();
      if (count === 0) {
        const saved = apply([op]);
        if (to) focus(to, saved, back);
        return;
      }
      setRemoval({ op, label: row.label, count, next: to, back });
    };
    return { label: `${row.label} 트랙 메뉴`, entries: [
      add(head.kind),
      { label: '위로 옮기기', icon: <ChevronUpIcon />, disabled: at === 0, onPick: move(head, 'up') },
      { label: '아래로 옮기기', icon: <ChevronIcon />, disabled: at === stack.length - 1, onPick: move(head, 'down') },
      { label: '트랙 지우기', icon: <TrashIcon />, disabled: stack.length <= 1, onPick: erase },
    ] };
  };
  const shown = content();
  const menuNode = menu && shown && <TimelineMenu key={menu.key} label={shown.label} anchor={menu.anchor} at={menu.at} within="window" entries={shown.entries} onClose={close} />;
  const modalNode = removal && (
    <Modal label="트랙 지우기" onClose={() => setRemoval(null)}>
      <h2 className="modal-head">트랙 지우기</h2>
      <p className="merge-names">「{removal.label}」 트랙과 항목 {removal.count}개를 지울까요?</p>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={() => setRemoval(null)}>취소</button>
        <button type="button" className="btn primary" onClick={() => { setRemoval(null); const saved = apply([removal.op]); if (removal.next) focus(removal.next, saved, removal.back); }}>지우기</button>
      </div>
    </Modal>
  );
  return { open, menuNode, modalNode };
}
