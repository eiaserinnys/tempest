import { useEffect, useState, type PointerEvent, type RefObject } from 'react';
import { GRAB_PX } from './drag-target';
import { edgeOwner, elementOf, type DragState, type Element, type Env, type TrackKey } from './element-kinds';
import type { Press } from './keys';
import { useDragScroll, type DragPointer } from './use-drag-scroll';

export type SlipDrag = { id: string; frames: number };
type Held = DragState & { slip: boolean; lane: Element['lane']; vertical: boolean; x0: number; y0: number; moved: boolean; height: number };
type Options = {
  env: Env; scroll: RefObject<HTMLElement | null>; canvas: RefObject<HTMLDivElement | null>; canEdit: boolean; slips: (id: string) => boolean;
  onTap: (id: string) => void; onShort: () => void; onDrop: (id: string, press: Press, refocus: boolean) => void;
  onSlipDrag: (slip: SlipDrag | null) => void; onSlip: (slip: SlipDrag) => void;
};

export function useElementDrag({ env, scroll, canvas, canEdit, slips, onTap, onShort, onDrop, onSlipDrag, onSlip }: Options) {
  const [held, setHeld] = useState<Held | null>(null);
  const { geo } = env;
  const frameOf = (clientX: number) => geo.frameAt(clientX - canvas.current!.getBoundingClientRect().left);
  const rowAt = (lane: Element['lane'], clientY: number): TrackKey | 'new' => {
    const root = canvas.current!;
    const below = (node: HTMLElement) => clientY < node.getBoundingClientRect().bottom;
    if (lane === 'audio') return [...root.querySelectorAll<HTMLElement>('.tl-lane.a:not(.tl-newrow)')].find(below)?.dataset.track ?? 'new';
    if (below(root.querySelector<HTMLElement>('.tl-ruler')!)) return 'new';
    const lanes = [...root.querySelectorAll<HTMLElement>('.tl-lane:not(.a, .t)')];
    return Number((lanes.find(below) ?? lanes.at(-1)!).dataset.track!.slice(1));
  };
  const slipOf = ({ id, dx }: Held): SlipDrag => ({ id, frames: -Math.round(dx / geo.pxPerFrame()) });
  const planOf = (state: Held) => elementOf(geo.doc, state.id)?.plan(env, state) ?? null;

  const start = (id: string, mode: DragState['mode']) => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const owner = mode === 'move' ? id : edgeOwner(geo.doc, id);
    const element = elementOf(geo.doc, owner);
    if (!element) return;
    event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); edgeScroll.begin(event);
    setHeld({
      id: owner, mode, slip: mode === 'move' && (event.ctrlKey || event.metaKey) && slips(owner), lane: element.lane, vertical: mode === 'move' && element.tracks.length > 0,
      x0: event.clientX, y0: event.clientY, dx: 0, moved: mode !== 'move' && element.lane === 'video', frame: frameOf(event.clientX), over: null, shift: event.shiftKey,
      height: scroll.current!.getBoundingClientRect().height,
    });
  };
  const cancel = () => { if (held?.slip) onSlipDrag(null); setHeld(null); };
  const move = (at: DragPointer) => {
    const scrolled = edgeScroll.update(at);
    if (!held) return;
    const dx = at.clientX - held.x0 + scrolled.x;
    const dy = at.clientY - held.y0 + scrolled.y;
    const sideways = held.mode === 'move' ? Math.abs(dx) > GRAB_PX : dx !== 0;
    const crossing = held.vertical && Math.abs(dy) > GRAB_PX;
    const next = { ...held, dx, frame: frameOf(at.clientX), moved: held.moved || (canEdit && (sideways || crossing)), shift: at.shiftKey, over: crossing ? rowAt(held.lane, at.clientY) : null };
    setHeld(next);
    if (next.slip && next.moved) onSlipDrag(slipOf(next));
  };
  const up = () => {
    const last = held; cancel();
    if (!last) return;
    if (!last.moved) { if (last.mode === 'move') onTap(last.id); return; }
    if (last.slip) { const slipped = slipOf(last); if (slipped.frames) onSlip(slipped); return; }
    const plan = planOf(last);
    if (plan?.target.block === 'short') onShort();
    else if (plan?.press) onDrop(last.id, plan.press, last.mode === 'move' || last.lane !== 'video');
  };
  const edgeScroll = useDragScroll(scroll, canvas, held !== null && !held.slip, canEdit, move);
  useEffect(() => {
    if (!held) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopImmediatePropagation(); cancel(); } };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [held !== null]);

  const target = held?.moved && !held.slip ? planOf(held)?.target ?? null : null;
  const adding = held?.moved && held.vertical && !held.slip ? held : null;
  return { held, target, adding, start, move, up, cancel };
}
