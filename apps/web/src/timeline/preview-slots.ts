export type Want = { item: string; media: string; time: number; shown: boolean };
export type Held = { item: string; media: string; time: number; start: number; end: number } | null;

export function assignSlots(wants: Want[], held: Held[], displayed: Set<number>, fits: (want: Want, index: number) => boolean, position: number): (number | null)[] {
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
  const keepRank = (slot: Held) => !slot ? { group: 0, away: 0 } : slot.end <= position ? { group: 1, away: position - slot.end } : { group: 2, away: slot.start - position };
  const giveAwayOrder = (a: number, b: number) => keepRank(held[a]).group - keepRank(held[b]).group || keepRank(held[b]).away - keepRank(held[a]).away;
  const leavingScreen = (want: Want) => !considered.some((other) => other.shown && other.item === want.item)
    && [...displayed].some((index) => held[index]?.item === want.item && held[index]?.media === want.media);
  considered.forEach((want, order) => {
    if (chosen[order] !== null || leavingScreen(want)) return;
    const spare = free((_slot, index) => !displayed.has(index)).sort(giveAwayOrder);
    const sameMedia = want.shown ? spare.filter((index) => held[index]?.media === want.media) : [];
    take(order, [...sameMedia, ...spare]);
  });
  return chosen;
}
