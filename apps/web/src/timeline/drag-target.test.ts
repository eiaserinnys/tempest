import { describe, expect, it } from 'vitest';
import type { Cut, EditDoc } from '../doc/types';
import { dragTarget, type DragSpec } from './drag-target';
import { Geometry } from './layout';

const t = (num: number, den = 1) => ({ num, den });

function cut(id: string, seqIn: number, seqOut: number, rest: Partial<Cut> = {}): Cut {
  return { id, rev: 0, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(seqOut - seqIn, 25), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...rest };
}
function doc(cuts: Cut[], grid = false): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: t(25), out_fps: t(25), length: 0 }, markers: { beat_grid: grid ? { bpm: 120, offset_frame: 0, bars: 4, source: null } : null, list: [] }, cuts, slates: [], text_slots: {}, texts: {},
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], project: { id: 'p1', category: 'c', kind: 'trailer', title: '시험', version: 1, hold: false },
  };
}

const FREE_PX = 56 / 25;
const spec = (base: EditDoc, id: string, rest: Partial<DragSpec>): DragSpec => {
  const geo = new Geometry(base);
  const moved = base.cuts.find((c) => c.id === id)!;
  return { geo, cut: moved, dx: 0, frame: moved.seq_in, over: moved.track, shift: false, playhead: 5000, room: null, ...rest };
};

describe('끌기 표: 일반 트랙', () => {
  const base = doc([cut('a', 0, 50), cut('b', 100, 150), cut('c', 0, 50, { track: 2 })]);

  it('같은 트랙에서 잡은 지점 기준으로 움직인 만큼 옮긴다', () => {
    const target = dragTarget(spec(base, 'a', { dx: 33 * FREE_PX }));
    expect(target).toMatchObject({ track: 1, seqIn: 33, end: 83, slot: null, fresh: false, block: null });
  });

  it('다른 트랙으로 놓으면 그 트랙에 놓이고 시간은 움직인 만큼이다', () => {
    const target = dragTarget(spec(base, 'a', { dx: 100 * FREE_PX, over: 2 }));
    expect(target).toMatchObject({ track: 2, seqIn: 100, end: 150, slot: null, block: null });
  });

  it('6px 안에서 같은 트랙 컷의 끝에 붙고 6px 밖에서는 붙지 않는다', () => {
    const near = dragTarget(spec(base, 'a', { dx: 148 * FREE_PX }));
    expect(near).toMatchObject({ seqIn: 150, end: 200, block: null });
    const far = dragTarget(spec(base, 'a', { dx: 145 * FREE_PX }));
    expect(far).toMatchObject({ seqIn: 145, block: 'overlap' });
  });

  it('6px 안에서 재생 위치에 붙는다', () => {
    const target = dragTarget(spec(base, 'a', { dx: 298 * FREE_PX, playhead: 300 }));
    expect(target).toMatchObject({ seqIn: 300, end: 350, block: null });
  });
});

describe('끌기 표: 겹침', () => {
  const base = doc([cut('a', 0, 50), cut('b', 100, 150), cut('c', 0, 50, { track: 2 })]);

  it('같은 트랙의 다른 컷과 겹치면 막힘으로 나온다', () => {
    expect(dragTarget(spec(base, 'a', { dx: 80 * FREE_PX }))).toMatchObject({ seqIn: 80, end: 130, block: 'overlap' });
  });

  it('다른 트랙의 컷과 겹쳐도 막힘이고 겹치지 않는 같은 시간의 다른 트랙은 열려 있다', () => {
    expect(dragTarget(spec(base, 'b', { dx: -100 * FREE_PX, over: 2 }))).toMatchObject({ track: 2, seqIn: 0, block: 'overlap' });
    expect(dragTarget(spec(base, 'b', { dx: -100 * FREE_PX, over: 3 }))).toMatchObject({ track: 3, seqIn: 0, block: null });
  });
});

describe('끌기 표: 새 트랙 띠', () => {
  it('트랙 번호가 지금 최대보다 하나 큰 트랙에 놓인다', () => {
    const base = doc([cut('a', 0, 50), cut('b', 100, 150, { track: 3 })]);
    const target = dragTarget(spec(base, 'a', { dx: 56 * FREE_PX, over: 'new' }));
    expect(target).toMatchObject({ track: 4, seqIn: 56, end: 106, slot: null, fresh: true, block: null });
  });
});

describe('끌기 표: 비트 트랙', () => {
  const base = doc([cut('x', 0, 50, { track: 2, src_out_t: t(2) }), cut('y', 0, 50, { slot: { from_marker: 0, to_marker: 4 } })], true);
  const geo = new Geometry(base);
  const second = geo.bars[1];

  it('V1의 빈 칸 위에 놓으면 그 칸에 붙고 길이가 칸에 맞는다', () => {
    const target = dragTarget(spec(base, 'x', { over: 1, frame: second.start + 5, room: 400 }));
    expect(target).toMatchObject({ track: 1, slot: second.slot, seqIn: second.start, end: second.end, fresh: false, block: null });
  });

  it('원본이 칸보다 짧으면 놓이지 않는다', () => {
    const target = dragTarget(spec(base, 'x', { over: 1, frame: second.start + 5, room: second.end - second.start - 1 }));
    expect(target).toMatchObject({ slot: second.slot, block: 'short' });
  });

  it('찬 칸에는 놓이지 않는다', () => {
    expect(dragTarget(spec(base, 'x', { over: 1, frame: 10 }))).toMatchObject({ slot: { from_marker: 0, to_marker: 4 }, block: 'overlap' });
  });

  it('V2 이상은 일반 트랙이라 칸에 붙지 않는다', () => {
    const target = dragTarget(spec(base, 'x', { over: 2, dx: 70 * FREE_PX, frame: 70 }));
    expect(target).toMatchObject({ track: 2, slot: null });
  });
});

describe('끌기 표: Shift', () => {
  it('시간은 그대로 두고 트랙만 바꾼다', () => {
    const base = doc([cut('a', 20, 70), cut('b', 200, 250, { track: 2 })]);
    expect(dragTarget(spec(base, 'a', { dx: 400, over: 3, shift: true }))).toMatchObject({ track: 3, seqIn: 20, end: 70, slot: null, block: null });
  });

  it('비트 트랙에 놓아도 칸에 붙이지 않는다', () => {
    const base = doc([cut('x', 20, 70, { track: 2 })], true);
    const second = new Geometry(base).bars[1];
    expect(dragTarget(spec(base, 'x', { over: 1, shift: true, frame: second.start + 5, dx: 300 }))).toMatchObject({ track: 1, seqIn: 20, end: 70, slot: null, block: null });
  });
});
