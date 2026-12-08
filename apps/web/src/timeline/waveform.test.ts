// The loudnessToOpacity and decimatePeaks tests are copied from hyperframes; the waveBars tests are tempest code.
// heygen-com/hyperframes packages/studio/src/player/components/audioWaveformPeaks.test.ts
// commit a14bd5265a3f8e76f3a7eebde7eff979661536e2
// Copyright 2026 HeyGen, Inc. Licensed under the Apache License, Version 2.0 (see THIRD_PARTY_NOTICES.md).
import { describe, expect, it } from "vitest";
import type { AudioClip } from "../doc/types";
import { decimatePeaks, loudnessToOpacity, waveBars } from "./waveform";

describe("loudnessToOpacity", () => {
  it("maps silence to the floor and the file peak to fully opaque", () => {
    expect(loudnessToOpacity(0)).toBe(0.64);
    expect(loudnessToOpacity(1)).toBe(1);
    expect(loudnessToOpacity(0.5)).toBeCloseTo(0.82, 5);
  });

  it("clamps out-of-range and non-finite peaks to the same floor or ceiling", () => {
    expect(loudnessToOpacity(-0.2)).toBe(0.64);
    expect(loudnessToOpacity(4)).toBe(1);
    expect(loudnessToOpacity(Number.NaN)).toBe(0.64);
  });
});

describe("decimatePeaks", () => {
  it("keeps a transient that a single sample in the bucket would miss", () => {
    const peaks = [0, 0, 0, 1, 0, 0, 0, 0];
    expect(decimatePeaks(peaks, 0, 1, 2)).toEqual([1, 0]);
  });

  it("windows to the trimmed source slice", () => {
    expect(decimatePeaks([0.1, 0.2, 0.9, 0.3], 0.5, 1, 1)).toEqual([0.9]);
  });

  it("returns no bars when there is nothing to draw", () => {
    expect(decimatePeaks([], 0, 1, 4)).toEqual([]);
    expect(decimatePeaks([0.5], 0, 1, 0)).toEqual([]);
  });
});

const FPS = { num: 25, den: 1 };
const PX_PER_FRAME = 2;

const clip = (over: Partial<AudioClip> = {}): AudioClip => ({
  id: "a", rev: 1, track: "music", media: "m", seq_in: 100, seq_out: 200, src_in_t: { num: 0, den: 1 },
  level_db: null, fade_in: 0, fade_out: 0, atempo: 1, ...over,
});

const bars = (sound: AudioClip, peaks: number[], barWidth: number, from = 0, to = 10_000) =>
  waveBars({ clip: sound, fps: FPS, map: { interval: 0.05, peaks }, pxPerFrame: PX_PER_FRAME, barWidth, from, to });

const heights = (list: { height: number }[]) => list.map((bar) => bar.height);

describe("waveBars", () => {
  it("starts at the source time the clip starts playing", () => {
    const peaks = Array.from({ length: 200 }, () => 0);
    peaks[0] = 1;
    peaks[40] = 0.5;
    expect(heights(bars(clip({ src_in_t: { num: 2, den: 1 } }), peaks, 2.5)).slice(0, 2)).toEqual([0.5, 0]);
  });

  it("covers twice the source time per bar at atempo 2", () => {
    const ramp = Array.from({ length: 200 }, (_, index) => (index + 1) / 200);
    const at = (atempo: number) => heights(bars(clip({ atempo }), ramp, 2.5));
    expect([at(1)[0], at(1)[10]]).toEqual([1 / 200, 11 / 200]);
    expect([at(2)[0], at(2)[10]]).toEqual([2 / 200, 22 / 200]);
  });

  it("draws silence past the end of the source", () => {
    const drawn = bars(clip(), Array.from({ length: 20 }, () => 1), 10);
    expect(heights(drawn)).toEqual([1, 1, 1, 1, 1, ...Array.from({ length: 15 }, () => 0)]);
  });

  it("shrinks bars linearly in a fade and multiplies overlapping fades", () => {
    const peaks = Array.from({ length: 200 }, () => 1);
    const rising = heights(bars(clip({ fade_in: 50 }), peaks, 20));
    [0.1, 0.3, 0.5, 0.7, 0.9, 1].forEach((gain, index) => expect(rising[index]).toBeCloseTo(gain, 6));
    const both = heights(bars(clip({ fade_in: 80, fade_out: 80 }), peaks, 20));
    expect(both[4]).toBeCloseTo((45 / 80) * (55 / 80), 6);
  });

  it("makes no bars outside the range to draw", () => {
    const peaks = Array.from({ length: 200 }, () => 1);
    expect(bars(clip(), peaks, 10, 40, 100).map((bar) => bar.x)).toEqual([40, 50, 60, 70, 80, 90]);
    expect(bars(clip(), peaks, 10, -500, 20).map((bar) => bar.x)).toEqual([0, 10]);
    expect(bars(clip(), peaks, 10, 180, 900).map((bar) => bar.x)).toEqual([180, 190]);
    expect(bars(clip(), peaks, 10, 400, 900)).toEqual([]);
  });
});
