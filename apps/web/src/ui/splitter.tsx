import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import './splitter.css';

type Props = {
  screen: string; name: string; label: string; target: string; neighbor: string; variable: string;
  axis?: 'x' | 'y'; edge: 'start' | 'end'; min: number; neighborMin: number; anchor?: string;
};

type Metrics = { value: number; max: number; left: number; top: number; length: number };

function useSplit(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const desired = useRef<number | null>(null);
  const drag = useRef<{ start: number; value: number; selection: string } | null>(null);
  const [metrics, setMetrics] = useState<Metrics>({ value: p.min, max: p.min, left: 0, top: 0, length: 0 });
  const key = `tempest:split:${p.screen}:${p.name}`;
  const axis = p.axis ?? 'x';
  const measure = useRef(() => {});

  useLayoutEffect(() => {
    const handle = ref.current!;
    const parent = handle.parentElement!;
    let target = parent.querySelector<HTMLElement>(p.target)!;
    const neighbor = parent.querySelector<HTMLElement>(p.neighbor)!;
    const stored = localStorage.getItem(key);
    desired.current = stored === null ? null : Number(stored);
    const update = () => {
      if (window.innerWidth <= 1024) return;
      const current = parent.querySelector<HTMLElement>(p.target)!;
      if (current !== target) { observer.unobserve(target); target = current; observer.observe(target); }
      const anchor = p.anchor ? parent.querySelector<HTMLElement>(p.anchor)! : target;
      const size = (element: HTMLElement) => axis === 'x' ? element.getBoundingClientRect().width : element.getBoundingClientRect().height;
      const total = size(target) + size(neighbor);
      const limit = p.name === 'tracks' ? parent.closest<HTMLElement>('.tl, .stl')!.clientWidth - p.neighborMin : total - p.neighborMin;
      const max = Math.max(p.min, limit);
      if (desired.current !== null) {
        const value = Math.max(p.min, Math.min(max, desired.current));
        const css = `${value}px`;
        if (parent.style.getPropertyValue(p.variable) !== css) parent.style.setProperty(p.variable, css);
      }
      const base = parent.getBoundingClientRect();
      const box = anchor.getBoundingClientRect();
      const gap = axis === 'x' ? parseFloat(getComputedStyle(parent).columnGap) || 0 : parseFloat(getComputedStyle(parent).rowGap) || 0;
      const next = axis === 'x'
        ? { value: size(target), max, left: (p.edge === 'end' ? box.right + gap / 2 : box.left - gap / 2) - base.left, top: box.top - base.top, length: box.height }
        : { value: size(target), max, left: box.left - base.left, top: (p.edge === 'end' ? box.bottom + gap / 2 : box.top - gap / 2) - base.top, length: box.width };
      setMetrics((old) => Object.keys(next).every((k) => Math.abs(old[k as keyof Metrics] - next[k as keyof Metrics]) < 0.1) ? old : next);
    };
    measure.current = update;
    const observer = new ResizeObserver(update);
    observer.observe(parent); observer.observe(target); observer.observe(neighbor);
    const mutations = new MutationObserver(update);
    mutations.observe(parent, { childList: true });
    const scroller = parent.closest<HTMLElement>('.tl, .stl');
    scroller?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    update();
    return () => { observer.disconnect(); mutations.disconnect(); scroller?.removeEventListener('scroll', update); window.removeEventListener('resize', update); parent.style.removeProperty(p.variable); };
  }, [axis, key, p.anchor, p.edge, p.min, p.name, p.neighbor, p.neighborMin, p.target, p.variable]);

  const change = (value: number) => {
    desired.current = Math.max(p.min, Math.min(metrics.max, value));
    localStorage.setItem(key, String(desired.current));
    measure.current();
  };
  const reset = () => {
    desired.current = null;
    localStorage.removeItem(key);
    ref.current!.parentElement!.style.removeProperty(p.variable);
    measure.current();
  };
  const end = () => {
    if (drag.current) document.body.style.userSelect = drag.current.selection;
    drag.current = null;
    ref.current?.classList.remove('dragging');
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true, focusVisible: false } as FocusOptions); event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { start: axis === 'x' ? event.clientX : event.clientY, value: metrics.value, selection: document.body.style.userSelect };
    document.body.style.userSelect = 'none';
    event.currentTarget.classList.add('dragging');
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const delta = (axis === 'x' ? event.clientX : event.clientY) - drag.current.start;
    change(drag.current.value + delta * (p.edge === 'end' ? 1 : -1));
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const forward = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
    const backward = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
    if (event.key !== forward && event.key !== backward) return;
    event.preventDefault(); event.stopPropagation();
    change(metrics.value + (event.key === forward ? 10 : -10) * (p.edge === 'end' ? 1 : -1));
  };
  return { ref, metrics, axis, down, move, end, onKey, reset };
}

export function Splitter(p: Props) {
  const { ref, metrics, axis, down, move, end, onKey, reset } = useSplit(p);
  const style = axis === 'x'
    ? { left: metrics.left, top: metrics.top, height: metrics.length }
    : { left: metrics.left, top: metrics.top, width: metrics.length };
  return <div ref={ref} className={`splitter ${axis}`} style={style} role="separator" tabIndex={0} aria-label={p.label}
    aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-valuemin={p.min} aria-valuemax={Math.round(metrics.max)} aria-valuenow={Math.round(metrics.value)}
    onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onKeyDown={onKey} onDoubleClick={reset} />;
}
