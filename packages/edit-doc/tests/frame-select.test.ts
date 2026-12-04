import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { frameTime, selectFrame } from '../src/index.js';

const dir = new URL('../../../fixtures/frame_select/', import.meta.url);
const fixtures = readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(new URL(name, dir), 'utf8')));

describe('frame selection fixtures', () => {
  it('covers CFR 60, 59.94, 25 and one VFR table', () => {
    expect(fixtures.map((fixture) => fixture.name).sort()).toEqual(['cfr_25', 'cfr_59.94', 'cfr_60', 'vfr_01']);
  });
  for (const fixture of fixtures) {
    it(`selects the expected frames for ${fixture.name}`, () => {
      const source = fixture.mode === 'cfr' ? { mode: 'cfr' as const, fps: fixture.fps } : { mode: 'vfr' as const, fps: fixture.fps, pts_table: fixture.pts_table };
      for (const item of fixture.cases) expect([item.t, selectFrame(source, item.t)]).toEqual([item.t, item.frame]);
      for (const item of fixture.inverse ?? []) expect(Math.abs(frameTime(source, item.frame) - item.t_sec)).toBeLessThan(1e-9);
    });
  }
});
