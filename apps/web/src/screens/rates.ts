import type { EditRate } from '../api';
import type { Rational } from '../doc/types';

export type RateChoice = { key: string; rate: Rational; fps: EditRate | null };
const STANDARD: RateChoice[] = [
  { key: '50', rate: { num: 50, den: 1 }, fps: 50 },
  { key: '59.94', rate: { num: 60000, den: 1001 }, fps: 59.94 },
  { key: '60', rate: { num: 60, den: 1 }, fps: 60 },
];

const value = (rate: Rational) => rate.num / rate.den;
export const rateLabel = (rate: Rational) => String(Math.round(value(rate) * 100) / 100);
export const sameRate = (a: Rational, b: Rational) => a.num * b.den === b.num * a.den;
export const halfRate = ({ num, den }: Rational): Rational => (num % 2 ? { num, den: den * 2 } : { num: num / 2, den });

export function rateChoices(current: Rational): RateChoice[] {
  if (STANDARD.some((choice) => sameRate(choice.rate, current))) return STANDARD;
  return [...STANDARD, { key: rateLabel(current), rate: current, fps: null }].sort((a, b) => value(a.rate) - value(b.rate));
}
