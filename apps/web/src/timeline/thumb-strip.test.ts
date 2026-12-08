// The computeThumbnailStrip and thumbnailFrameForTile tests are copied from hyperframes; the cutStrip tests are tempest code.
// heygen-com/hyperframes packages/studio/src/player/components/thumbnailUtils.test.ts
// commit a14bd5265a3f8e76f3a7eebde7eff979661536e2
// Copyright 2026 HeyGen, Inc. Licensed under the Apache License, Version 2.0 (see THIRD_PARTY_NOTICES.md).
import { describe, expect, it } from "vitest";
import type { Cut, MediaDetail } from "../doc/types";
import { computeThumbnailStrip, cutStrip, thumbnailFrameForTile } from "./thumb-strip";

describe("computeThumbnailStrip", () => {
  it("sizes tiles by aspect ratio at the clip height", () => {
    expect(computeThumbnailStrip(500, 16 / 9, 40).frameW).toBe(71);
    expect(computeThumbnailStrip(500, 2.7, 40).frameW).toBe(108);
  });

  it("repeats tiles to cover the container width", () => {
    const { frameW, frameCount } = computeThumbnailStrip(500, 1, 40);
    expect(frameW).toBe(40);
    expect(frameCount).toBe(13);
    expect(frameCount * frameW).toBeGreaterThanOrEqual(500);
  });

  it("paints tiles across the full clip past the shared visible-frame budget", () => {
    expect(computeThumbnailStrip(14_400, 16 / 9, 40).frameCount).toBeGreaterThan(33);
  });

  it("returns one tile until the container is measured", () => {
    expect(computeThumbnailStrip(0, 16 / 9, 40).frameCount).toBe(1);
    expect(computeThumbnailStrip(-10, 16 / 9, 40).frameCount).toBe(1);
    expect(computeThumbnailStrip(500, 16 / 9, 0).frameCount).toBe(1);
  });

  it("falls back to 16:9 for degenerate aspects", () => {
    const expected = Math.round(40 * (16 / 9));
    expect(computeThumbnailStrip(300, 0, 40).frameW).toBe(expected);
    expect(computeThumbnailStrip(300, -2, 40).frameW).toBe(expected);
    expect(computeThumbnailStrip(300, Number.NaN, 40).frameW).toBe(expected);
    expect(computeThumbnailStrip(300, Number.POSITIVE_INFINITY, 40).frameW).toBe(expected);
  });

  it("never returns a zero-width tile (avoids divide-by-zero repeat counts)", () => {
    const { frameW, frameCount } = computeThumbnailStrip(300, 0.001, 40);
    expect(frameW).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(frameCount)).toBe(true);
  });

  it("keeps narrow tiles above a caller-owned minimum", () => {
    expect(computeThumbnailStrip(300, 0.25, 40, 48)).toEqual({
      frameW: 48,
      frameCount: 7,
    });
  });
});

describe("thumbnailFrameForTile", () => {
  it("shows the clip's last frame in the last tile, and the slice under each other tile's centre", () => {
    // 8 slices and the end frame.
    expect([0, 1, 2].map((tile) => thumbnailFrameForTile(tile, 3, 9))).toEqual([1, 4, 8]);
    // 2 slices and the end frame across 4 tiles.
    expect([0, 1, 2, 3].map((tile) => thumbnailFrameForTile(tile, 4, 3))).toEqual([0, 0, 1, 2]);
    expect(thumbnailFrameForTile(0, 1, 9)).toBe(4);
  });
});

describe("cutStrip", () => {
  const fps = { num: 30, den: 1 };
  const detail = (times: number[]) => ({
    probe: JSON.stringify({ width: 1600, height: 900 }),
    views: { thumbs: times.map((t) => ({ t, url: `${t}.jpg` })) },
  }) as unknown as MediaDetail;
  const cut = (seconds: number, speed = 1, srcIn = 0) =>
    ({ seq_in: 90, seq_out: 90 + seconds * 30, src_in_t: { num: srcIn, den: 1 }, speed }) as Cut;
  const whole = { height: 45, from: -10_000, to: 10_000 };
  const everySecond = Array.from({ length: 40 }, (_, t) => t);
  const urls = (strip: ReturnType<typeof cutStrip>) => strip!.tiles.map((tile) => tile.url);

  it("starts a 10 second cut with the first one second picture after its start and ends with the last one before its last frame", () => {
    const strip = cutStrip({ ...whole, cut: cut(10), fps, detail: detail(everySecond), width: 320 });
    expect(strip!.frameW).toBe(80);
    expect(urls(strip)).toEqual(["1.jpg", "3.jpg", "5.jpg", "9.jpg"]);
  });

  it("picks from the 10 seconds of source behind a 5 second cut at speed 2", () => {
    const strip = cutStrip({ ...whole, cut: cut(5, 2, 20), fps, detail: detail(everySecond), width: 320 });
    expect(urls(strip)).toEqual(["21.jpg", "23.jpg", "25.jpg", "29.jpg"]);
  });

  it("leaves a one tile cut, and a cut without a one second picture in range, to the single cutThumb picture", () => {
    expect(cutStrip({ ...whole, cut: cut(10), fps, detail: detail(everySecond), width: 80 })).toBeNull();
    expect(cutStrip({ ...whole, cut: cut(10), fps, detail: detail([20, 21]), width: 320 })).toBeNull();
    expect(cutStrip({ ...whole, cut: cut(10), fps, detail: undefined, width: 320 })).toBeNull();
  });

  it("lists no tile outside the visible range", () => {
    const strip = cutStrip({ cut: cut(30), fps, detail: detail(everySecond), width: 8000, height: 45, from: 4000, to: 4400 });
    expect(strip!.tiles.map((tile) => tile.index)).toEqual([50, 51, 52, 53, 54]);
    expect(cutStrip({ cut: cut(30), fps, detail: detail(everySecond), width: 800, height: 45, from: 900, to: 1200 })!.tiles).toEqual([]);
  });
});
