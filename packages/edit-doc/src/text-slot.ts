export type DefaultSlotName = 'title' | 'caption';
type Canvas = { w: number; h: number };

const isDefaultSlotName = (name: string): name is DefaultSlotName => name === 'title' || name === 'caption';

export function defaultTextSlot(name: DefaultSlotName, { w, h }: Canvas) {
  const place = (size: number, y: number, anchor: 'top' | 'bottom', maxWidth: number) =>
    ({ size: Math.round(h * size), pos: [w / 2, Math.round(h * y)] as [number, number], anchor, max_width: maxWidth });
  if (name === 'title') return place(0.05, 0.1, 'top', w - 120);
  return w >= h ? place(0.045, 0.9, 'bottom', Math.round(w * 0.88)) : place(0.035, 0.78, 'bottom', w - 120);
}

export function resolveTextSlot<T extends object>(cueSlot: string | null, slots: Record<string, T>, unstyled: T, canvas: Canvas) {
  const name = cueSlot ?? 'caption';
  if (slots[name]) return { name, slot: { ...unstyled, ...slots[name] } };
  if (isDefaultSlotName(name)) return { name, slot: { ...unstyled, ...defaultTextSlot(name, canvas) } };
  return { name: 'Default', slot: slots.Default ?? unstyled };
}
