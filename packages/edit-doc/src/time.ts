import type { Rational } from '@tempest/contracts';

export type Fps = { num: number; den: number };
export type PtsTable = { time_base_num: number; time_base_den: number; pts: number[] };
export type FrameSource = { mode: 'cfr'; fps: Fps } | { mode: 'vfr'; fps: Fps; pts_table: PtsTable };
export const CFR_EPSILON = 1e-6;

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
export function rat(num: number, den: number): Rational {
  const sign = den < 0 ? -1 : 1; const divisor = gcd(num, den) || 1;
  return { num: (sign * num) / divisor, den: (sign * den) / divisor };
}
export const seconds = (t: Rational) => t.num / t.den;
export const add = (a: Rational, b: Rational) => rat(a.num * b.den + b.num * a.den, a.den * b.den);
export const sub = (a: Rational, b: Rational) => rat(a.num * b.den - b.num * a.den, a.den * b.den);
export const compare = (a: Rational, b: Rational) => Math.sign(a.num * b.den - b.num * a.den);
export const fromSeconds = (value: number) => rat(Math.round(value * 1_000_000), 1_000_000);

export function framesToTime(frames: number, fps: Fps, speed = 1): Rational {
  return speed === 1 ? rat(frames * fps.den, fps.num) : rat(Math.round(frames * fps.den * speed * 1000), fps.num * 1000);
}
export function seqLength(inT: Rational, outT: Rational, speed: number, fps: Fps) {
  return Math.round(((seconds(outT) - seconds(inT)) / speed) * (fps.num / fps.den));
}

function shiftedPts(source: Extract<FrameSource, { mode: 'vfr' }>) {
  const { time_base_num: tbNum, time_base_den: tbDen, pts } = source.pts_table;
  const sec = pts.map((value) => (value * tbNum) / tbDen);
  const shift = sec.length > 1 ? sec[1] - source.fps.den / source.fps.num : sec[0];
  return sec.map((value) => value - shift);
}

export function selectFrame(source: FrameSource, t: Rational): number {
  if (source.mode === 'cfr') return Math.floor((t.num / t.den) * (source.fps.num / source.fps.den) + CFR_EPSILON);
  const table = shiftedPts(source); const target = seconds(t);
  let low = 0; let high = table.length - 1;
  while (low < high) { const mid = (low + high) >> 1; if (table[mid] < target) low = mid + 1; else high = mid; }
  return low > 0 && Math.abs(table[low - 1] - target) <= Math.abs(table[low] - target) ? low - 1 : low;
}

export function frameTime(source: FrameSource, frame: number): number {
  return source.mode === 'cfr' ? (frame * source.fps.den) / source.fps.num : shiftedPts(source)[frame];
}

type Ending = { seq_out: number };
export type DocEndInput = {
  sequence: { length: number; fps: Fps };
  markers: { beat_grid: { bpm: number; offset_frame: number } | null };
  cuts: readonly Ending[]; slates: readonly { slot: { to_marker: number } }[];
  texts: Record<string, readonly Ending[]>; audio: { clips: readonly Ending[] };
};

export function docEnd(doc: DocEndInput): number {
  if (doc.sequence.length > 0) return doc.sequence.length;
  const { beat_grid: grid } = doc.markers; const { fps } = doc.sequence;
  const slates = grid ? doc.slates.map((slate) => grid.offset_frame + Math.floor((slate.slot.to_marker * 60 * fps.num) / (grid.bpm * fps.den) + 0.5)) : [];
  const ends = [...doc.cuts, ...doc.audio.clips, ...Object.values(doc.texts).flat()].map((item) => item.seq_out);
  return Math.max(0, ...ends, ...slates);
}
