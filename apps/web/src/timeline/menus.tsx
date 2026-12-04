import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Overwrite } from '../doc/types';
import { SearchIcon, TextIcon } from '../icons';
import { personName } from '../people';

const GAP = 4;

export function SlotMenu({ anchor, onFind, onSlate, onClose }: { anchor: HTMLElement; onFind: () => void; onSlate: () => void; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const node = menu.current!;
    const wrap = (node.offsetParent ?? document.body).getBoundingClientRect();
    const frame = anchor.closest('.ed-tl')!.getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    const floor = Math.min(frame.bottom, window.innerHeight) - GAP;
    const below = at.bottom + GAP;
    const top = below + node.offsetHeight <= floor ? below : at.top - GAP - node.offsetHeight;
    const clampedTop = Math.max(frame.top + GAP, Math.min(top, floor - node.offsetHeight));
    const left = Math.max(frame.left + GAP, Math.min(at.left, frame.right - GAP - node.offsetWidth));
    setPlace({ left: left - wrap.left, top: clampedTop - wrap.top });
  }, [anchor]);
  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [onClose]);
  const keys = (event: KeyboardEvent) => {
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
    if (event.key === 'Tab') { event.preventDefault(); onClose(); }
  };
  return (
    <div ref={menu} className="pop slot-menu" role="menu" aria-label="빈 칸" style={{ left: place?.left ?? 0, top: place?.top ?? 0 }} onKeyDown={keys}>
      <button type="button" role="menuitem" className="menu-item" onClick={onFind}><SearchIcon />이 칸에 맞는 씬 찾기</button>
      <button type="button" role="menuitem" className="menu-item" onClick={onSlate}><TextIcon />슬레이트 넣기</button>
    </div>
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
