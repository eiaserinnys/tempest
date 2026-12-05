export type Want = { item: string; media: string; time: number; shown: boolean };
export type Held = { item: string; media: string; time: number } | null;

export function assignSlots(wants: Want[], held: Held[], displayed: Set<number>, fits: (want: Want, index: number) => boolean): (number | null)[] {
  const chosen: (number | null)[] = wants.map(() => null);
  const taken = new Set<number>();
  const take = (order: number, candidates: number[]) => {
    const index = candidates[0];
    if (index === undefined) return;
    chosen[order] = index; taken.add(index);
  };
  const free = (test: (slot: Held, index: number) => boolean) => held.map((_slot, index) => index).filter((index) => !taken.has(index) && test(held[index], index));
  const considered = wants.slice(0, held.length);
  considered.forEach((want, order) => {
    const matching = free((slot, index) => slot?.item === want.item && slot.media === want.media && (displayed.has(index) ? want.shown && fits(want, index) : true));
    const distance = (index: number) => displayed.has(index) ? -1 : Math.abs(held[index]!.time - want.time);
    take(order, matching.sort((a, b) => distance(a) - distance(b)));
  });
  considered.forEach((want, order) => {
    if (chosen[order] !== null) return;
    const spare = (test: (slot: Held) => boolean) => free((slot, index) => !displayed.has(index) && test(slot));
    take(order, [...spare((slot) => slot?.media === want.media), ...spare((slot) => !slot), ...spare(() => true)]);
  });
  return chosen;
}
