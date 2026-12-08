import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { NumField, type NumProps } from './num-field';
import './slider.css';

type Props = NumProps & { min: number; max: number; initial: number; log?: boolean; onLive?: (value: number | null) => void; knob?: Ref<HTMLDivElement> };

const unit = (value: number) => Math.min(1, Math.max(0, value));
const ARROWS: Record<string, 1 | -1> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

export function SliderField({ min, max, initial, log, onLive, knob, ...field }: Props) {
  const { label, value, show, fit, step, disabled, onCommit } = field;
  const [dragged, setDragged] = useState<number | null>(null);
  const drag = useRef<{ from: number; to: number } | null>(null);
  const live = useRef(onLive);
  live.current = onLive;
  useEffect(() => () => { if (drag.current) live.current?.(null); }, []);
  const shown = dragged ?? value;
  const at = max <= min ? 0 : unit(log ? Math.log(shown / min) / Math.log(max / min) : (shown - min) / (max - min));
  const commit = (next: number, from = value) => { if (next !== from) void onCommit(next, true); };

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const rail = event.currentTarget.firstElementChild!.getBoundingClientRect();
    const point = unit((event.clientX - rail.left) / rail.width);
    const next = fit(log ? min * (max / min) ** point : min + point * (max - min));
    if (next === drag.current!.to) return;
    drag.current!.to = next;
    setDragged(next);
    onLive?.(next);
  };
  const finish = (keep: boolean) => {
    const done = drag.current;
    if (!done) return;
    drag.current = null;
    if (keep) commit(done.to, done.from);
    setDragged(null);
    onLive?.(null);
  };
  const press = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = ARROWS[event.key];
    const next = direction ? fit(value + direction * step * (event.shiftKey ? 10 : 1)) : event.key === 'Home' ? fit(min) : event.key === 'End' ? fit(max) : null;
    if (next === null) return;
    event.preventDefault();
    commit(next);
  };

  return (
    <span className="slide">
      <div ref={knob} className="slider" role="slider" tabIndex={disabled ? undefined : 0} aria-label={`${label} 조절`} aria-disabled={disabled || undefined}
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={shown} aria-valuetext={`${show(shown)}${field.unit ?? ''}`} style={{ '--at': `${at * 100}%` } as CSSProperties}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { from: value, to: value };
          follow(e);
        }}
        onPointerMove={(e) => { if (drag.current) follow(e); }} onPointerUp={() => finish(true)} onPointerCancel={() => finish(false)} onLostPointerCapture={() => finish(true)}
        onDoubleClick={() => { if (!disabled) commit(fit(initial)); }} onKeyDown={press}>
        <span className="slider-rail"><span className="slider-fill" /><span className="slider-knob" /></span>
      </div>
      <NumField {...field} value={shown} />
    </span>
  );
}
