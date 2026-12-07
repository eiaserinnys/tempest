import { docEnd as endOf, type DocEndInput } from '../../../../packages/edit-doc/src/time';
import type { BeatGrid, EditDoc, Probe, ProxyInfo, Rational } from './types';

export const docEnd = (doc: EditDoc) => endOf(doc as DocEndInput);

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
export function rat(num: number, den = 1): Rational {
  const sign = den < 0 ? -1 : 1; const divisor = gcd(num, den) || 1;
  return { num: (sign * num) / divisor, den: (sign * den) / divisor };
}
export const sec = (t: Rational) => t.num / t.den;
export const addT = (a: Rational, b: Rational) => rat(a.num * b.den + b.num * a.den, a.den * b.den);
export const subT = (a: Rational, b: Rational) => rat(a.num * b.den - b.num * a.den, a.den * b.den);
export const fromSec = (value: number) => rat(Math.round(value * 1_000_000), 1_000_000);
export const frameT = (frames: number, fps: Rational, speed = 1) => (speed === 1 ? rat(frames * fps.den, fps.num) : rat(Math.round(frames * fps.den * speed * 1000), fps.num * 1000));
export const toFrames = (t: Rational, fps: Rational) => Math.round(sec(t) * (fps.num / fps.den));

export function gridFrame(grid: BeatGrid, beat: number, fps: Rational) {
  return grid.offset_frame + Math.round(((beat * 60) / grid.bpm) * (fps.num / fps.den));
}
export function beatsIn(grid: BeatGrid, frames: number, fps: Rational) {
  const perBeat = (60 / grid.bpm) * (fps.num / fps.den);
  return Math.max(0, Math.floor((frames - grid.offset_frame) / perBeat));
}

export function proxyFrameTime(frame: number, fps: Rational) { return (frame * fps.den) / fps.num; }
export function proxyFrame(t: number, fps: Rational) { return Math.floor(t * (fps.num / fps.den) + 1e-6); }

export const parseJson = <T>(value: string | null | undefined): T | null => (value ? JSON.parse(value) as T : null);
export const probeOf = (value: string | null) => parseJson<Probe>(value);
export const proxyOf = (value: string | null) => parseJson<ProxyInfo>(value);
export const hasSound = (media: { probe: string | null } | null | undefined) => probeOf(media?.probe ?? null)?.has_audio === true;
export function fpsOf(probe: Probe | null, proxy: ProxyInfo | null): Rational | null {
  if (proxy) return { num: proxy.fps_num, den: proxy.fps_den };
  return probe?.fps_num && probe.fps_den ? { num: probe.fps_num, den: probe.fps_den } : null;
}

export function clock(seconds: number, digits = 1) {
  const sign = seconds < 0 ? '-' : ''; const value = Math.abs(seconds);
  const m = Math.floor(value / 60); const s = value - m * 60;
  return `${sign}${m}:${s.toFixed(digits).padStart(digits ? 3 + digits : 2, '0')}`;
}
export const lengthLabel = (seconds: number) => `${seconds.toFixed(1)}초`;
export function timecode(frame: number, fps: Rational) {
  const rate = Math.round(fps.num / fps.den); const total = Math.max(0, frame);
  const f = total % rate; const s = Math.floor(total / rate);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}:${pad(f)}`;
}
