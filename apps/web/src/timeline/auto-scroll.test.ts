// Copied from hyperframes (only the import path differs).
// heygen-com/hyperframes packages/studio/src/player/components/timelineEditing.test.ts
// commit a14bd5265a3f8e76f3a7eebde7eff979661536e2
// Copyright 2026 HeyGen, Inc. Licensed under the Apache License, Version 2.0 (see THIRD_PARTY_NOTICES.md).
import { describe, expect, it } from "vitest";
import { resolveTimelineAutoScroll } from "./auto-scroll";

describe("resolveTimelineAutoScroll", () => {
  it("does not scroll when the pointer stays away from the edges", () => {
    expect(
      resolveTimelineAutoScroll(
        {
          left: 100,
          top: 100,
          right: 500,
          bottom: 400,
        },
        300,
        250,
      ),
    ).toEqual({ x: 0, y: 0 });
  });

  it("scrolls upward and leftward near the top-left edge", () => {
    expect(
      resolveTimelineAutoScroll(
        {
          left: 100,
          top: 100,
          right: 500,
          bottom: 400,
        },
        110,
        120,
      ),
    ).toEqual({ x: -9, y: -6 });
  });

  it("scrolls downward and rightward near the bottom-right edge", () => {
    expect(
      resolveTimelineAutoScroll(
        {
          left: 100,
          top: 100,
          right: 500,
          bottom: 400,
        },
        490,
        380,
      ),
    ).toEqual({ x: 9, y: 6 });
  });

  it("uses the time-grid edge instead of the viewport edge when labels are sticky", () => {
    expect(
      resolveTimelineAutoScroll(
        {
          left: 100,
          top: 100,
          right: 700,
          bottom: 400,
        },
        340,
        250,
        232,
      ),
    ).toEqual({ x: -10, y: 0 });
  });

  it("caps auto-scroll speed when the pointer moves inside the sticky labels", () => {
    expect(
      resolveTimelineAutoScroll(
        {
          left: 100,
          top: 100,
          right: 700,
          bottom: 400,
        },
        120,
        250,
        232,
      ),
    ).toEqual({ x: -12, y: 0 });
  });
});
