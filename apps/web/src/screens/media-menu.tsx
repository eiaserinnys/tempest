import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { FolderIcon, MoreIcon, NextIcon, TrashIcon } from '../icons';

export type Destination = { id: string; title: string };
type Props = { onTrash: () => void; destinations: Destination[]; onMove: ((to: Destination) => void) | null };

export function MediaMenu({ onTrash, destinations, onMove }: Props) {
  const [view, setView] = useState<'closed' | 'main' | 'move'>('closed');
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const open = view !== 'closed';
  const close = () => { setView('closed'); button.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    box.current!.querySelector<HTMLElement>('[role=menuitem]')!.focus();
  }, [view, open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setView('closed'); };
    const width = window.innerWidth;
    const resized = () => { if (window.innerWidth !== width) setView('closed'); };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', resized);
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', resized); };
  }, [open]);

  const keys = (event: KeyboardEvent) => {
    if (!open) return;
    const items = [...box.current!.querySelectorAll<HTMLElement>('[role=menuitem]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    if (event.key === 'Tab') { event.preventDefault(); close(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  };

  return (
    <div ref={box} className="row-menu" onKeyDown={keys}>
      <button ref={button} type="button" className="ibtn" aria-label="더 보기" title="더 보기" aria-haspopup="menu" aria-expanded={open} onClick={() => setView(open ? 'closed' : 'main')}><MoreIcon /></button>
      {view === 'main' && (
        <div className="pop" role="menu" aria-label="파일">
          {onMove && destinations.length > 0 && <button type="button" role="menuitem" className="menu-item" aria-haspopup="menu" onClick={() => setView('move')}><FolderIcon /><span className="grow">다른 프로젝트로 옮기기</span><NextIcon /></button>}
          <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); onTrash(); }}><TrashIcon />지우기</button>
        </div>
      )}
      {view === 'move' && onMove && (
        <div className="pop" role="menu" aria-label="옮길 프로젝트">
          {destinations.map((to) => <button key={to.id} type="button" role="menuitem" className="menu-item" onClick={() => { close(); onMove(to); }}><FolderIcon /><span className="ell">{to.title}</span></button>)}
        </div>
      )}
    </div>
  );
}
