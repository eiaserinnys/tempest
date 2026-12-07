import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Overwrite } from '../doc/types';
import { personName } from '../people';

const GAP = 4;

export type MenuAt = { left: number; top: number; bottom: number };
export type MenuEntry = { label: string; icon: ReactNode; disabled?: boolean; onPick: () => void };

type MenuProps = { label: string; anchor: HTMLElement; at?: MenuAt; pressedTop?: number; avoid?: HTMLElement; framed?: boolean; entries: MenuEntry[]; onClose: () => void };

export function TimelineMenu({ label, anchor, at, pressedTop, avoid, framed, entries, onClose }: MenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    if (pressedTop !== undefined) window.scrollBy(0, anchor.getBoundingClientRect().top - pressedTop);
    const node = menu.current!;
    const wrap = (node.offsetParent ?? document.body).getBoundingClientRect();
    const frame = anchor.closest('.ed-tl')!.getBoundingClientRect();
    const box = at ?? (avoid ?? anchor).getBoundingClientRect();
    const start = at?.left ?? anchor.getBoundingClientRect().left;
    const floor = Math.min(frame.bottom, window.innerHeight) - GAP;
    const below = box.bottom + GAP;
    const top = below + node.offsetHeight <= floor ? below : box.top - GAP - node.offsetHeight;
    const roof = framed ? Math.max(GAP, Math.min(frame.top + GAP, floor - node.offsetHeight)) : GAP;
    const clampedTop = Math.max(roof, Math.min(top, floor - node.offsetHeight));
    const left = Math.max(frame.left + GAP, Math.min(start, frame.right - GAP - node.offsetWidth));
    setPlace({ left: left - wrap.left, top: clampedTop - wrap.top });
  }, [anchor, at, pressedTop, avoid, framed]);
  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) close.current(); };
    const resized = () => close.current();
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', resized);
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', resized); };
  }, []);
  const keys = (event: KeyboardEvent) => {
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[(index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
    if (event.key === 'Tab') { event.preventDefault(); onClose(); }
  };
  return (
    <div ref={menu} className="pop slot-menu" role="menu" aria-label={label} style={{ left: place?.left ?? 0, top: place?.top ?? 0 }} onKeyDown={keys} onContextMenu={(e) => e.preventDefault()}>
      {entries.map((entry) => (
        <button key={entry.label} type="button" role="menuitem" className="menu-item" aria-disabled={entry.disabled || undefined} onClick={() => { if (!entry.disabled) entry.onPick(); }}>{entry.icon}{entry.label}</button>
      ))}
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
