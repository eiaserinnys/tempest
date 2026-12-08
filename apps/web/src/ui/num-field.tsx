import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Outcome } from '../doc/types';
import { Stepper } from './controls';
import './num-field.css';

export type NumProps = {
  label: string; value: number; show: (value: number) => string; parse: (typed: number) => number; fit: (value: number) => number;
  unit?: string; step: number; signed?: boolean; disabled: boolean; onCommit: (value: number, idle?: boolean) => Promise<Outcome>;
};

export function NumField({ label, value, show, parse, fit, unit, step, signed, disabled, onCommit }: NumProps) {
  const [draft, setDraft] = useState(show(value));
  useEffect(() => setDraft(show(value)), [value]);
  const input = useRef<HTMLInputElement>(null);
  const held = useRef(false);
  useLayoutEffect(() => { if (held.current && document.activeElement === input.current) input.current!.select(); }, [draft]);
  const hold = () => { held.current = true; input.current!.select(); };
  const sending = useRef<number | null>(null);
  const stored = useRef(value);
  stored.current = value;
  const typed = () => draft.trim() === '' ? NaN : Number(draft);
  const entered = () => Number.isFinite(typed()) && draft !== show(value) ? parse(typed()) : value;
  const send = (next: number, idle: boolean) => {
    if (next === value) { setDraft(show(value)); return; }
    if (next === sending.current) return;
    sending.current = next;
    void onCommit(next, idle).then((outcome) => { sending.current = null; if (outcome !== 'ok') setDraft(show(stored.current)); });
  };
  const nudge = (direction: 1 | -1) => {
    const next = fit(entered() + direction * step);
    setDraft(show(next));
    if (next !== value) send(next, true);
    hold();
  };
  return (
    <span className="input num-field">
      <input ref={input} type="text" inputMode={signed ? 'text' : 'decimal'} aria-label={label} data-shortcuts={draft === show(value) ? 'idle' : 'typing'} value={draft} disabled={disabled}
        onChange={(e) => { held.current = false; setDraft(e.target.value); }} onPointerDown={() => { held.current = false; }} onBlur={() => { held.current = false; send(entered(), false); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); send(entered(), false); hold(); }
          if (e.key === 'Escape') setDraft(show(value));
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); nudge(e.key === 'ArrowUp' ? 1 : -1); }
        }} />
      {unit && <span className="meta">{unit}</span>}
    </span>
  );
}

export function TimeField(props: Omit<NumProps, 'step'>) {
  const { label, value, fit, disabled, onCommit } = props;
  const step = (frames: number) => {
    const next = fit(value + frames);
    if (next !== value) void onCommit(next, true);
  };
  if (disabled) return <NumField {...props} step={1} />;
  return <span className="time-field"><Stepper value={<NumField {...props} step={1} />} less={`${label} 1프레임 빼기`} more={`${label} 1프레임 더하기`} disabled={disabled} onStep={step} /></span>;
}
