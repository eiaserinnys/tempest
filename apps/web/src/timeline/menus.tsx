import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Media } from '../api';
import type { Overwrite } from '../doc/types';
import { CheckIcon, MusicIcon, SearchIcon, TextIcon, UploadIcon } from '../icons';
import { personName } from '../people';
import { followLink } from '../router';

const GAP = 4;
const ITEMS = '[role^=menuitem]:not(:disabled)';

type PopProps = { anchor: HTMLElement; label: string; className: string; within: 'timeline' | 'window'; onClose: () => void; children: ReactNode };

function PopMenu({ anchor, label, className, within, onClose, children }: PopProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const node = menu.current!;
    const wrap = (node.offsetParent ?? document.body).getBoundingClientRect();
    const frame = within === 'timeline' ? anchor.closest('.ed-tl')!.getBoundingClientRect() : { top: 0, left: 0, right: document.documentElement.clientWidth, bottom: window.innerHeight };
    const at = anchor.getBoundingClientRect();
    const floor = Math.min(frame.bottom, window.innerHeight) - GAP;
    const below = at.bottom + GAP;
    const top = below + node.offsetHeight <= floor ? below : at.top - GAP - node.offsetHeight;
    const clampedTop = Math.max(frame.top + GAP, Math.min(top, floor - node.offsetHeight));
    const left = Math.max(frame.left + GAP, Math.min(at.left, frame.right - GAP - node.offsetWidth));
    setPlace({ left: left - wrap.left, top: clampedTop - wrap.top });
  }, [anchor, within]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    menu.current?.querySelector<HTMLElement>(ITEMS)?.focus();
    const outside = (event: PointerEvent) => { const target = event.target as Node; if (!menu.current?.contains(target) && !anchor.contains(target)) close.current(); };
    const resized = () => close.current();
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', resized);
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', resized); };
  }, [anchor]);
  const keys = (event: KeyboardEvent) => {
    const items = [...menu.current!.querySelectorAll<HTMLElement>(ITEMS)];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
    if (event.key === 'Tab') { event.preventDefault(); onClose(); }
  };
  return (
    <div ref={menu} className={className} role="menu" aria-label={label} style={{ left: place?.left ?? 0, top: place?.top ?? 0 }} onKeyDown={keys}>
      {children}
    </div>
  );
}

export function SlotMenu({ anchor, onFind, onSlate, onClose }: { anchor: HTMLElement; onFind: () => void; onSlate: () => void; onClose: () => void }) {
  return (
    <PopMenu anchor={anchor} label="빈 칸" className="pop slot-menu" within="timeline" onClose={onClose}>
      <button type="button" role="menuitem" className="menu-item" onClick={onFind}><SearchIcon />이 칸에 맞는 씬 찾기</button>
      <button type="button" role="menuitem" className="menu-item" onClick={onSlate}><TextIcon />슬레이트 넣기</button>
    </PopMenu>
  );
}

type SoundProps = { anchor: HTMLElement; label: string; files: Media[]; current: string | null; uploadPath: string; onPick: (file: Media) => void; onClose: () => void };

export function SoundMenu({ anchor, label, files, current, uploadPath, onPick, onClose }: SoundProps) {
  return (
    <PopMenu anchor={anchor} label={label} className="pop slot-menu sound-menu" within="window" onClose={onClose}>
      {files.map((file) => (
        <button key={file.id} type="button" role={current === null ? 'menuitem' : 'menuitemradio'} aria-checked={current === null ? undefined : file.id === current}
          className={file.id === current ? 'menu-item on' : 'menu-item'} disabled={file.status !== 'ready'} title={file.name} onClick={() => onPick(file)}>
          <MusicIcon /><span className="grow ell">{file.name}</span>
          {file.status !== 'ready' && <span className="meta">{file.status === 'failed' ? '실패' : '처리 중'}</span>}
          {file.id === current && <CheckIcon />}
        </button>
      ))}
      {files.length === 0 && (
        <>
          <p className="meta pop-note">올린 소리 파일이 없어요</p>
          <a role="menuitem" className="menu-item" href={uploadPath} onClick={followLink}><UploadIcon />올리기</a>
        </>
      )}
    </PopMenu>
  );
}

export function UndoConfirm({ overwrites, onConfirm, onCancel }: { overwrites: Overwrite[]; onConfirm: () => void; onCancel: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, []);
  return (
    <div ref={box} className="pop undo-confirm" role="alertdialog" aria-label="되돌리기 확인" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}>
      <p>뒤에 고친 것 {overwrites.length}개도 함께 바뀌어요</p>
      <ul className="meta">{overwrites.slice(0, 4).map((o) => <li key={o.batch_id}>{personName(o.by)}<span className="sep" aria-hidden="true" />{o.touched.length}곳</li>)}</ul>
      <div className="row pop-foot"><span className="sp" /><button type="button" className="btn" onClick={onCancel}>취소</button><button type="button" className="btn primary" onClick={onConfirm}>그래도 되돌리기</button></div>
    </div>
  );
}
