import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { PrprojSequence } from '../api';
import { clock } from '../doc/time';
import { ChevronIcon, SequenceIcon } from '../icons';
import { planOf } from './model';

type Props = { sequences: PrprojSequence[]; tps: number; value: string; onChange: (id: string) => void };

function Summary({ sequence, tps }: { sequence: PrprojSequence; tps: number }) {
  const plan = planOf(sequence, tps, new Set());
  return <><span className="grow ell">{sequence.name}</span><span className="meta seq-n">컷 {plan.cuts}<span className="sep" aria-hidden="true" />{clock(plan.seconds, 2)}</span></>;
}

export function SequencePicker({ sequences, tps, value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const current = sequences.find((s) => s.id === value) ?? sequences[0];

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role=option][aria-selected=true]')?.focus();
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = () => { setOpen(false); button.current?.focus(); };
  const pick = (id: string) => { onChange(id); close(); };
  const keys = (event: KeyboardEvent) => {
    const items = [...box.current!.querySelectorAll<HTMLElement>('[role=option]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    if (event.key === 'Tab') setOpen(false);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[Math.max(0, Math.min(items.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus(); }
  };

  return (
    <div ref={box} className="seq-pick">
      <button ref={button} type="button" className="input seq-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`시퀀스 ${current.name}`} onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); } }}>
        <SequenceIcon /><Summary sequence={current} tps={tps} /><ChevronIcon />
      </button>
      {open && (
        <div className="pop seq-list" role="listbox" aria-label="시퀀스" onKeyDown={keys}>
          {sequences.map((s) => (
            <button key={s.id} type="button" role="option" aria-selected={s.id === current.id} tabIndex={-1} className={s.id === current.id ? 'menu-item on' : 'menu-item'} onClick={() => pick(s.id)}>
              <Summary sequence={s} tps={tps} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
