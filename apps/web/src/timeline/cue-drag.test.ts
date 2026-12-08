import { describe, expect, it } from 'vitest';
import type { EditDoc } from '../doc/types';
import { GRAB_PX, slideTarget, spanEdgeTarget } from './drag-target';
import { Geometry } from './layout';

const t = (num: number, den = 1) => ({ num, den });
const cue = (id: string, seqIn: number, seqOut: number) => ({ id, rev: 0, seq_in: seqIn, seq_out: seqOut, text: id, slot: null, pos: null, size: null, color: null });

function doc(texts: Record<string, ReturnType<typeof cue>[]>): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: t(25), out_fps: t(25), length: 0 },
    markers: { beat_grid: null, list: [] },
    cuts: [], cells: [], slates: [], text_slots: {}, texts,
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } },
    outputs: [], project: { id: 'p1', category: 'c', kind: 'longform', title: '시험', version: 1, hold: false },
  };
}

const PLAY_FAR = 9000;
const moving = cue('k0', 100, 150);
const geo = new Geometry(doc({ KO: [moving, cue('k1', 300, 360)], EN: [cue('e0', 600, 660)] }));
const ppf = geo.pxPerFrame();
const reach = Math.floor(GRAB_PX / ppf);

const slide = (frames: number) => slideTarget(geo, moving, frames * ppf, PLAY_FAR, 'KO');
const edge = (side: 'in' | 'out', frames: number) => spanEdgeTarget(geo, moving, side, frames * ppf, PLAY_FAR, 'KO');

describe('자막 끌기 스냅', () => {
  it('이동은 같은 언어 다른 자막의 시작이나 끝에 시작과 끝이 붙는다', () => {
    expect(slide(360 + reach - 100)).toEqual({ seqIn: 360, end: 410, snapFrame: 360 });
    expect(slide(300 - reach - 150)).toEqual({ seqIn: 250, end: 300, snapFrame: 300 });
  });

  it('양 끝 끌기는 같은 언어 다른 자막의 시작이나 끝에 붙는다', () => {
    expect(edge('out', 300 - reach - 150)).toEqual({ seqIn: 100, end: 300, snapFrame: 300 });
    expect(edge('out', 360 + reach - 150)).toEqual({ seqIn: 100, end: 360, snapFrame: 360 });
    const late = cue('k2', 400, 450);
    const lateGeo = new Geometry(doc({ KO: [late, cue('k1', 300, 360)] }));
    expect(spanEdgeTarget(lateGeo, late, 'in', (360 + reach - 400) * lateGeo.pxPerFrame(), PLAY_FAR, 'KO')).toEqual({ seqIn: 360, end: 450, snapFrame: 360 });
  });

  it('다른 언어 자막에는 붙지 않는다', () => {
    expect(slide(600 + reach - 100)).toEqual({ seqIn: 600 + reach, end: 650 + reach, snapFrame: null });
    expect(edge('out', 660 + reach - 150)).toEqual({ seqIn: 100, end: 660 + reach, snapFrame: null });
  });

  it('언어를 주지 않은 소리 끌기는 자막에 붙지 않는다', () => {
    expect(slideTarget(geo, moving, (360 + reach - 100) * ppf, PLAY_FAR)).toEqual({ seqIn: 360 + reach, end: 410 + reach, snapFrame: null });
  });
});

describe('자막 끌기 경계', () => {
  it('이동은 시작이 0 아래로 가지 않고 길이를 지킨다', () => {
    expect(slide(-500)).toMatchObject({ seqIn: 0, end: 50 });
  });

  it('양 끝 끌기는 길이가 1프레임 아래로 줄지 않고 시작이 0 아래로 가지 않는다', () => {
    expect(edge('in', 500)).toMatchObject({ seqIn: 149, end: 150 });
    expect(edge('out', -500)).toMatchObject({ seqIn: 100, end: 101 });
    expect(edge('in', -500)).toMatchObject({ seqIn: 0, end: 150 });
  });
});
