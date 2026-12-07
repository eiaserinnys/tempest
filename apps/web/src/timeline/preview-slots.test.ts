import { describe, expect, it } from 'vitest';
import { assignSlots, type Held, type Want } from './preview-slots';

const CUT = 10;
const AHEAD = 6;
const SLOTS = 9;

const held = (index: number): Held => ({ item: `c${index}`, media: `m${index}`, time: 0, start: index * CUT, end: (index + 1) * CUT });
const want = (index: number, shown: boolean): Want => ({ item: `c${index}`, media: `m${index}`, time: 0, shown });

function playThrough(cuts: number) {
  const slots: Held[] = Array.from({ length: SLOTS }, () => null);
  let displayed = new Set<number>();
  for (let current = 0; current < cuts; current += 1) {
    const wants = Array.from({ length: AHEAD }, (_, ahead) => want(current + ahead, ahead === 0));
    const chosen = assignSlots(wants, slots, displayed, () => true, current * CUT);
    chosen.forEach((index, order) => { if (index !== null) slots[index] = held(current + order); });
    displayed = new Set([chosen[0]!]);
  }
  return { slots, displayed };
}

const slotOf = (slots: Held[], index: number) => slots.findIndex((slot) => slot?.item === `c${index}`);

describe('assignSlots', () => {
  it.each([1, 2, 3])('직전 %i번째 컷을 다시 원하면 그 컷을 쥔 슬롯을 그대로 배정한다', (back) => {
    const { slots, displayed } = playThrough(12);
    const holding = slotOf(slots, 11 - back);
    expect(holding).toBeGreaterThanOrEqual(0);
    expect(assignSlots([want(11 - back, true)], slots, displayed, () => true, (11 - back) * CUT)).toEqual([holding]);
  });

  it('빈 슬롯이 없으면 가장 오래 지난 컷의 슬롯을 가져가고 직전 컷의 슬롯은 남긴다', () => {
    const slots = [5, 0, 7, 2, 8, 3, 6, 1, 4].map(held);
    const displayed = new Set([slotOf(slots, 4)]);
    const [taken] = assignSlots([want(9, false)], slots, displayed, () => true, 4 * CUT);
    expect(taken).toBe(slotOf(slots, 0));
    expect(taken).not.toBe(slotOf(slots, 3));
  });
});
