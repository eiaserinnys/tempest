import { useEffect, useRef, type RefObject } from 'react';
import { resolveTimelineAutoScroll } from './auto-scroll';
import { GRAB_PX } from './drag-target';

export type DragPointer = { clientX: number; clientY: number; shiftKey: boolean };
type Held = { origin: DragPointer; at: DragPointer; left: number; top: number; maxLeft: number; maxTop: number; travelled: boolean };

const advance = (now: number, by: number, max: number) => (by > 0 ? Math.max(now, Math.min(max, now + by)) : Math.max(0, now + by));

export function useDragScroll(scroll: RefObject<HTMLElement | null>, canvas: RefObject<HTMLElement | null>, dragging: boolean, canEdit: boolean, follow: (at: DragPointer) => void) {
  const held = useRef<Held | null>(null);
  const latest = useRef(follow);
  latest.current = follow;
  useEffect(() => {
    if (!dragging) return;
    let frame = requestAnimationFrame(function step() {
      frame = requestAnimationFrame(step);
      const node = scroll.current; const body = canvas.current; const drag = held.current;
      if (!node || !body || !drag?.travelled) return;
      const view = node.getBoundingClientRect();
      const ruler = body.querySelector<HTMLElement>('.tl-ruler')!.offsetHeight;
      const by = resolveTimelineAutoScroll({ left: view.left, top: view.top + ruler, right: view.right, bottom: view.bottom }, drag.at.clientX, drag.at.clientY, body.offsetLeft);
      const { scrollLeft, scrollTop } = node;
      node.scrollLeft = advance(scrollLeft, by.x, drag.maxLeft);
      const rows = Math.abs(drag.at.clientY - drag.origin.clientY) > GRAB_PX ? by.y : 0;
      node.scrollTop = advance(scrollTop, rows, Math.max(drag.maxTop, body.offsetHeight - node.clientHeight));
      if (node.scrollLeft !== scrollLeft || node.scrollTop !== scrollTop) latest.current(drag.at);
    });
    return () => cancelAnimationFrame(frame);
  }, [dragging]);

  return {
    begin({ clientX, clientY, shiftKey }: DragPointer) {
      const node = scroll.current!; const origin = { clientX, clientY, shiftKey };
      held.current = { origin, at: origin, left: node.scrollLeft, top: node.scrollTop, maxLeft: node.scrollWidth - node.clientWidth, maxTop: node.scrollHeight - node.clientHeight, travelled: false };
    },
    update({ clientX, clientY, shiftKey }: DragPointer) {
      const drag = held.current; const node = scroll.current!;
      if (!drag) return { x: 0, y: 0 };
      drag.at = { clientX, clientY, shiftKey };
      drag.travelled ||= canEdit && (Math.abs(clientX - drag.origin.clientX) > GRAB_PX || Math.abs(clientY - drag.origin.clientY) > GRAB_PX);
      return { x: node.scrollLeft - drag.left, y: node.scrollTop - drag.top };
    },
  };
}
