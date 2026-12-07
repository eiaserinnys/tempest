import { describe, expect, it } from 'vitest';
import type { EditDoc } from '../doc/types';
import { Geometry } from './layout';
import { rulerMarks } from './ruler';

const doc = {
  sequence: { w: 1920, h: 1080, fps: { num: 25, den: 1 } }, markers: { beat_grid: { bpm: 120, offset_frame: 10, bars: 4, source: null }, list: [] },
  cuts: [], cells: [], slates: [], texts: {}, audio: { tracks: {}, clips: [] },
} as unknown as EditDoc;

describe('눈금의 갈래', () => {
  it('박자 눈금은 unit이고 마디 첫 박만 major다', () => {
    const units = rulerMarks(new Geometry(doc), 0, 400).filter((mark) => mark.kind === 'unit');
    expect(units.slice(0, 5).map((mark) => mark.major)).toEqual([true, false, false, false, true]);
  });

  it('확대해서 생긴 프레임 눈금은 frame이다', () => {
    const marks = rulerMarks(new Geometry(doc, 8), 0, 400);
    expect(marks.some((mark) => mark.kind === 'frame')).toBe(true);
    expect(marks.filter((mark) => mark.kind === 'frame').every((mark) => !mark.major)).toBe(true);
    expect(marks.filter((mark) => mark.kind === 'unit').length).toBeGreaterThan(0);
  });
});
