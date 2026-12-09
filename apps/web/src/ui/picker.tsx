import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { ChevronIcon } from '../icons';
import './picker.css';

type Props = {
  listLabel: string; buttonLabel: string; icon: ReactNode; options: { id: string; content: ReactNode; face?: ReactNode; disabled?: boolean }[]; value: string; onChange: (id: string) => void; className?: string; floatAbove?: RefObject<HTMLElement | null>; floatBelow?: boolean;
};

function markHidden(list: HTMLElement) {
  list.toggleAttribute('data-up', list.scrollTop > 1);
  list.toggleAttribute('data-down', list.scrollTop + list.clientHeight < list.scrollHeight - 1);
}

function keepClear(row: HTMLElement) {
  const list = row.parentElement!;
  const margin = parseFloat(getComputedStyle(row).scrollMarginTop);
  list.scrollTop = Math.min(row.offsetTop - margin, Math.max(list.scrollTop, row.offsetTop + row.offsetHeight + margin - list.clientHeight));
}

function float(list: HTMLElement, button: HTMLElement, floor: HTMLElement | null) {
  const at = button.getBoundingClientRect();
  const margins = 2 * parseFloat(getComputedStyle(list).marginTop);
  if (!floor) list.style.maxHeight = `${window.innerHeight - at.bottom - margins}px`;
  const below = !floor || at.bottom + list.offsetHeight + margins <= floor.getBoundingClientRect().top;
  Object.assign(list.style, { left: `${at.left}px`, width: `${at.width}px`, top: below ? `${at.bottom}px` : 'auto', bottom: below ? 'auto' : `${window.innerHeight - at.top}px` });
}

export function Picker({ listLabel, buttonLabel, icon, options, value, onChange, className, floatAbove, floatBelow }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const current = options.find((option) => option.id === value) ?? options[0];
  const floating = Boolean(floatAbove || floatBelow);

  useLayoutEffect(() => {
    if (open && floating) float(box.current!.querySelector<HTMLElement>('[role=listbox]')!, button.current!, floatAbove?.current ?? null);
  }, [open, floating, floatAbove]);

  useEffect(() => {
    if (!open) return;
    const list = box.current!.querySelector<HTMLElement>('[role=listbox]')!;
    const selected = list.querySelector<HTMLElement>('[aria-selected=true]')!;
    list.scrollTop = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;
    if (!floating) list.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    selected.focus({ preventScroll: true });
    markHidden(list);
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const resized = () => setOpen(false);
    const scrolled = (event: Event) => { if (floating && event.target !== list) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', resized);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('scroll', scrolled, true); window.removeEventListener('resize', resized); };
  }, [open, floating]);

  const close = () => { setOpen(false); button.current?.focus(); };
  const pick = (id: string) => { onChange(id); close(); };
  const keys = (event: KeyboardEvent) => {
    const items = [...box.current!.querySelectorAll<HTMLElement>('[role=option]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); }
    if (event.key === 'Tab' && open) close();
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && open) { event.preventDefault(); const next = items[Math.max(0, Math.min(items.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]; next.focus(); keepClear(next); }
  };

  return (
    <div ref={box} className={className ? `picker ${className}` : 'picker'} onKeyDown={keys}>
      <button ref={button} type="button" className="input picker-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={buttonLabel} onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); } }}>
        {icon}{current.face ?? current.content}<ChevronIcon />
      </button>
      {open && (
        <div className={floating ? 'pop picker-list floating' : 'pop picker-list'} role="listbox" aria-label={listLabel} onScroll={(e) => markHidden(e.currentTarget)}>
          {options.map((option) => (
            <button key={option.id} type="button" role="option" aria-selected={option.id === current.id} tabIndex={-1} aria-disabled={option.disabled || undefined} className={option.id === current.id ? 'menu-item on' : 'menu-item'} onClick={() => { if (!option.disabled) pick(option.id); }}>
              {option.content}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
