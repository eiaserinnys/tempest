import { describe, expect, it } from 'vitest';
import type { Cut, EditDoc } from '../doc/types';
import { dragTarget, GRAB_PX, snapSpan, snapTargets } from './drag-target';
import { Geometry } from './layout';

const t = (num: number, den = 1) => ({ num, den });

function cut(id: string, seqIn: number, seqOut: number, rest: Partial<Cut> = {}): Cut {
  return { id, rev: 0, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(seqOut - seqIn, 25), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...rest };
}
function doc(cuts: Cut[], opts: { grid?: boolean; markers?: number[]; audio?: [number, number][] } = {}): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: t(25), out_fps: t(25), length: 0 },
    markers: { beat_grid: opts.grid ? { bpm: 120, offset_frame: 0, bars: 4, source: null } : null, list: (opts.markers ?? []).map((frame, i) => ({ id: `k${i}`, frame, label: '' })) as never },
    cuts, cells: [], slates: [], text_slots: {}, texts: {},
    audio: { tracks: {}, clips: (opts.audio ?? []).map(([a, b], i) => ({ id: `au${i}`, track: 'music', media: 'm2', seq_in: a, seq_out: b })) as never, mutes: [], target: { lufs: -14, tp: -1.5 } },
    outputs: [], project: { id: 'p1', category: 'c', kind: 'longform', title: '시험', version: 1, hold: false },
  };
}

const FREE_PX = 56 / 25;
const PLAY_FAR = 9000;

describe('snapTargets', () => {
  it('재생 위치, 박자 마커, 위아래 컷과 슬레이트와 오디오 클립의 시작과 끝을 모은다', () => {
    const base = doc([cut('a', 0, 47), cut('b', 100, 150), cut('c', 200, 260, { track: 2 })], { grid: true, markers: [333], audio: [[400, 480]] });
    const geo = new Geometry(base);
    const targets = snapTargets(geo, 'a', 777);
    for (const frame of [777, 100, 150, 200, 260, 333, 400, 480, geo.beatFrame(0), geo.beatFrame(3)]) expect(targets).toContain(frame);
    expect(targets).not.toContain(47);
  });
});

describe('snapSpan', () => {
  const targets = [100, 200];
  it('시작이 후보에 반경 안이면 시작이 붙는다', () => expect(snapSpan(97, 30, targets, 4)).toEqual({ start: 100, at: 100 }));
  it('끝이 후보에 반경 안이면 끝이 붙는다', () => expect(snapSpan(170, 28, targets, 4)).toEqual({ start: 172, at: 200 }));
  it('반경 밖이면 붙지 않는다', () => expect(snapSpan(90, 30, targets, 4)).toEqual({ start: 90, at: null }));
  it('시작과 끝이 모두 가까우면 더 가까운 쪽에 붙는다', () => expect(snapSpan(98, 100, targets, 5)).toEqual({ start: 100, at: 100 }));
});

describe('끌기 스냅: 시작과 끝 양쪽', () => {
  const base = doc([cut('a', 0, 50, { track: 2 }), cut('v1', 300, 350), cut('v2', 100, 150, { track: 2 })], { grid: true, markers: [600], audio: [[800, 900]] });
  const geo = new Geometry(base);
  const ppf = geo.pxPerFrame();
  const spec = (id: string, dx: number, rest = {}) => {
    const moved = base.cuts.find((c) => c.id === id)!;
    return { geo, cut: moved, dx: dx * ppf, frame: moved.seq_in, over: moved.track ?? 1, shift: false, playhead: PLAY_FAR, room: null, ...rest };
  };
  const free = doc([cut('a', 0, 50), cut('v2', 100, 150, { track: 2 }), cut('v3', 400, 450, { track: 3 })], { markers: [600], audio: [[800, 900]] });
  const fgeo = new Geometry(free);
  const fspec = (dx: number, rest = {}) => ({ geo: fgeo, cut: free.cuts[0], dx: dx * fgeo.pxPerFrame(), frame: 0, over: 1 as const, shift: false, playhead: PLAY_FAR, room: null, ...rest });
  const reach = GRAB_PX / fgeo.pxPerFrame();

  it('시작이 다른 트랙 컷의 끝에 붙는다', () => {
    const r = dragTarget(fspec(148));
    expect(r).toMatchObject({ seqIn: 150, end: 200, snapFrame: 150 });
  });
  it('끝이 다른 트랙 컷의 시작에 붙는다', () => {
    const r = dragTarget(fspec(352));
    expect(r.end).toBe(400);
    expect(r.snapFrame).toBe(400);
  });
  it('시작이 다른 트랙 컷의 시작에 붙고 끝이 그 시작에 붙는다', () => {
    expect(dragTarget(fspec(99)).seqIn).toBe(100);
    expect(dragTarget(fspec(99)).snapFrame).toBe(100);
    expect(dragTarget(fspec(51))).toMatchObject({ seqIn: 50, end: 100, snapFrame: 100 });
  });
  it('박자 마커에 시작과 끝이 각각 붙는다', () => {
    expect(dragTarget(fspec(599))).toMatchObject({ seqIn: 600, snapFrame: 600 });
    expect(dragTarget(fspec(549))).toMatchObject({ end: 600, seqIn: 550, snapFrame: 600 });
  });
  it('오디오 클립 시작과 끝에 붙는다', () => {
    expect(dragTarget(fspec(801))).toMatchObject({ seqIn: 800, snapFrame: 800 });
    expect(dragTarget(fspec(851))).toMatchObject({ end: 900, snapFrame: 900 });
  });
  it('재생 위치에 시작과 끝이 붙는다', () => {
    expect(dragTarget(fspec(299, { playhead: 300 }))).toMatchObject({ seqIn: 300, snapFrame: 300 });
    expect(dragTarget(fspec(249, { playhead: 300 }))).toMatchObject({ end: 300, snapFrame: 300 });
  });
  it('격자의 박자 프레임에 붙는다', () => {
    const target = dragTarget(spec('a', 0, { dx: (geo.beatFrame(2) - 1) * ppf }));
    expect(target.seqIn).toBe(geo.beatFrame(2));
    expect(target.snapFrame).toBe(geo.beatFrame(2));
  });
  it('반경 밖이면 붙지 않고 snapFrame이 비어 있다', () => {
    const r = dragTarget(fspec(150 + Math.ceil(reach) + 2));
    expect(r.snapFrame).toBeNull();
    expect(r.seqIn).toBe(150 + Math.ceil(reach) + 2);
  });
  it('Shift에서는 시간이 그대로이고 붙지 않는다', () => {
    expect(dragTarget(fspec(149, { shift: true, over: 3 }))).toMatchObject({ seqIn: 0, end: 50, snapFrame: null });
  });
  it('반경은 줌 배율에 따라 프레임으로 환산된다', () => {
    for (const [zoom, inside, outside] of [[0.5, 5, 6], [1, 2, 3], [4, 0, 1]]) {
      const zoomed = new Geometry(free, zoom);
      const px = zoomed.pxPerFrame();
      expect(px).toBeCloseTo(fgeo.pxPerFrame() * zoom);
      const at = (frames: number) => dragTarget({ ...fspec(0), geo: zoomed, dx: (150 + frames) * px }).snapFrame;
      expect(at(inside)).toBe(150);
      expect(at(outside)).toBeNull();
    }
  });
});

describe('Geometry 줌', () => {
  it('배율이 x, frameAt, width, pxPerFrame에 반영되고 0.1에서 16으로 제한된다', () => {
    const base = doc([cut('a', 0, 50)]);
    const one = new Geometry(base);
    const two = new Geometry(base, 2);
    expect(two.pxPerFrame()).toBeCloseTo(one.pxPerFrame() * 2);
    expect(two.x(50)).toBeCloseTo(one.x(50) * 2);
    expect(two.width()).toBeCloseTo(one.width() * 2);
    expect(two.frameAt(two.x(80))).toBe(80);
    expect(new Geometry(base, 100).zoom).toBe(16);
    expect(new Geometry(base, 0.001).zoom).toBe(0.1);
  });
});
