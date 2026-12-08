// loudnessToOpacity and decimatePeaks are copied unchanged from hyperframes; the rest of this file is tempest code.
// heygen-com/hyperframes packages/studio/src/player/components/audioWaveformPeaks.ts
// commit a14bd5265a3f8e76f3a7eebde7eff979661536e2
// Copyright 2026 HeyGen, Inc. Licensed under the Apache License, Version 2.0 (see THIRD_PARTY_NOTICES.md).
import type { PeaksResponse } from '@tempest/contracts';
import type { AudioClip, Rational } from '../doc/types';
import { fadeAt, sourceSecondsAt } from './clip-sound';

/** Quietest bar that still clears the timeline contrast gate on the 70% pill. */
const LOUDNESS_OPACITY_FLOOR = 0.64;

const LOUDNESS_OPACITY_SPAN = 1 - LOUDNESS_OPACITY_FLOOR;

/** Peak is 0–1 against the file's own maximum. Hotter peaks paint more opaque. */
export function loudnessToOpacity(peak: number): number {
  if (!Number.isFinite(peak)) return LOUDNESS_OPACITY_FLOOR;
  const clamped = Math.min(1, Math.max(0, peak));
  return LOUDNESS_OPACITY_FLOOR + LOUDNESS_OPACITY_SPAN * clamped;
}

/**
 * Max-in-bucket over the trimmed peak window, one value per bar.
 * A point sample drops a transient that sits between bar columns.
 */
export function decimatePeaks(
  peaks: readonly number[],
  startFraction: number,
  endFraction: number,
  barCount: number,
): number[] {
  if (barCount <= 0 || peaks.length === 0) return [];
  const startFractionClamped = Math.min(1, Math.max(0, startFraction));
  const endFractionClamped = Math.min(1, Math.max(startFractionClamped, endFraction));
  const start = Math.floor(startFractionClamped * peaks.length);
  const endIndex = Math.ceil(endFractionClamped * peaks.length);
  const end = Math.max(start + 1, Math.min(peaks.length, endIndex));
  const span = end - start;
  const bars: number[] = [];
  for (let index = 0; index < barCount; index++) {
    let from = start + Math.floor((index * span) / barCount);
    let to = start + Math.floor(((index + 1) * span) / barCount);
    if (to <= from) {
      from = Math.min(from, end - 1);
      to = from + 1;
    }
    let max = 0;
    for (let cursor = from; cursor < to; cursor++) {
      const value = peaks[cursor] ?? 0;
      if (value > max) max = value;
    }
    bars.push(max);
  }
  return bars;
}

export type PeakMap = Pick<Extract<PeaksResponse, { status: 'ready' }>, 'interval' | 'peaks'>;
export type WaveSpec = { clip: AudioClip; fps: Rational; map: PeakMap; pxPerFrame: number; barWidth: number; from: number; to: number };

const SECONDS_SLACK = 1e-9;

export const loudestOf = (peaks: readonly number[]) => peaks.reduce((loudest, peak) => Math.max(loudest, peak), 0);

export function waveBars({ clip, fps, map, pxPerFrame, barWidth, from, to }: WaveSpec) {
  const loudest = loudestOf(map.peaks);
  if (!loudest) return [];
  const width = (clip.seq_out - clip.seq_in) * pxPerFrame;
  const length = map.peaks.length * map.interval;
  const first = Math.max(0, Math.floor(from / barWidth));
  const count = Math.max(0, Math.ceil(Math.min(width, to) / barWidth) - first);
  return Array.from({ length: count }, (_, at) => {
    const x = (first + at) * barWidth;
    const near = clip.seq_in + x / pxPerFrame;
    const far = clip.seq_in + Math.min(width, x + barWidth) / pxPerFrame;
    const start = sourceSecondsAt(clip, near, fps) + SECONDS_SLACK;
    const end = sourceSecondsAt(clip, far, fps) - SECONDS_SLACK;
    const loudness = start < length ? decimatePeaks(map.peaks, start / length, end / length, 1)[0] / loudest : 0;
    return { x, height: loudness * fadeAt(clip, (near + far) / 2), opacity: loudnessToOpacity(loudness) };
  });
}
