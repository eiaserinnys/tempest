// ThumbnailStripLayout, thumbnailFrameForTile and computeThumbnailStrip are copied unchanged from hyperframes; the rest of this file is tempest code.
// heygen-com/hyperframes packages/studio/src/player/components/thumbnailUtils.ts
// commit a14bd5265a3f8e76f3a7eebde7eff979661536e2
// Copyright 2026 HeyGen, Inc. Licensed under the Apache License, Version 2.0 (see THIRD_PARTY_NOTICES.md).
import { probeOf, sec } from '../doc/time';
import type { Cut, MediaDetail, Rational } from '../doc/types';
import { fpsValue } from './layout';

export interface ThumbnailStripLayout {
  /** Width of a single tile, in CSS px. */
  frameW: number;
  /** Number of tiles needed to fill the container. */
  frameCount: number;
}

/**
 * The decoded frame tile `index` of `tileCount` shows, of a strip's `frameCount`: the last tile
 * shows the clip's last frame; the others the slice (videoThumbnailTimestamps) holding their centre.
 */
export function thumbnailFrameForTile(
  index: number,
  tileCount: number,
  frameCount: number,
): number {
  if (frameCount < 2) return 0;
  if (tileCount > 1 && index >= tileCount - 1) return frameCount - 1;
  const slices = frameCount - 1;
  return Math.min(slices - 1, Math.floor(((index + 0.5) * slices) / tileCount));
}

/**
 * Compute the film-strip tile layout for a clip thumbnail: tiles as tall as
 * the measured strip, sized by the media's aspect ratio, repeated to fill the
 * clip width. Degenerate aspects (0, negative, NaN, Infinity) fall back to 16:9.
 */
export function computeThumbnailStrip(
  containerWidth: number,
  aspect: number,
  clipHeight: number,
  minFrameWidth = 1,
): ThumbnailStripLayout {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const frameW = Math.max(minFrameWidth, Math.round(clipHeight * safeAspect));
  const measured = containerWidth > 0 && clipHeight > 0;
  const frameCount = measured ? Math.max(1, Math.ceil(containerWidth / frameW)) : 1;
  return { frameW, frameCount };
}

export type StripSpec = { cut: Cut; fps: Rational; detail: MediaDetail | undefined; width: number; height: number; from: number; to: number };
export type CutStrip = { layout: string; frameW: number; tiles: { index: number; url: string }[] };

export function stripLayout(detail: MediaDetail, width: number, height: number) {
  const probe = probeOf(detail.probe);
  return computeThumbnailStrip(width, Number(probe?.width) / Number(probe?.height), height);
}

export function cutStrip({ cut, fps, detail, width, height, from, to }: StripSpec): CutStrip | null {
  if (!detail) return null;
  const { frameW, frameCount } = stripLayout(detail, width, height);
  if (frameCount < 2) return null;
  const first = sec(cut.src_in_t);
  const last = first + ((cut.seq_out - cut.seq_in - 1) / fpsValue(fps)) * cut.speed;
  const shots = detail.views.thumbs.filter((shot) => shot.t >= first - 1e-6 && shot.t <= last + 1e-6).sort((a, b) => a.t - b.t);
  if (!shots.length) return null;
  const start = Math.max(0, Math.floor(from / frameW));
  const shown = Math.max(0, Math.min(frameCount, Math.ceil(to / frameW)) - start);
  const layout = `${frameCount}:${shots.length}:${shots[0].url}:${shots[shots.length - 1].url}`;
  return { layout, frameW, tiles: Array.from({ length: shown }, (_, at) => ({ index: start + at, url: shots[thumbnailFrameForTile(start + at, frameCount, shots.length)].url })) };
}
