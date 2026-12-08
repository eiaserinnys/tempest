import { describe, expect, it } from 'vitest';
import type { Cell, Cut, EditDoc } from '../doc/types';
import { dragTarget, resizeTarget, trimTarget, type DragSpec, type TrimSpec } from './drag-target';
import { Geometry } from './layout';

const t = (num: number, den = 1) => ({ num, den });

function cut(id: string, seqIn: number, seqOut: number, rest: Partial<Cut> = {}): Cut {
  return { id, rev: 0, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(seqOut - seqIn, 25), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...rest };
}
const cell = (id: string, track: number, seqIn: number, seqOut: number): Cell => ({ id, rev: 0, track, seq_in: seqIn, seq_out: seqOut, origin: 'manual' });
function doc(cuts: Cut[], grid = false, cells: Cell[] = []): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: t(25), out_fps: t(25), length: 0 }, markers: { beat_grid: grid ? { bpm: 120, offset_frame: 0, bars: 4, source: null } : null, list: [] }, cuts, cells, slates: [], text_slots: {}, texts: {},
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], project: { id: 'p1', category: 'c', kind: 'longform', title: '시험', version: 1, hold: false },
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

  it('마디에 들지 않은 컷은 찬 칸에 놓이지 않는다', () => {
    expect(dragTarget(spec(base, 'x', { over: 1, frame: 10 }))).toMatchObject({ slot: { from_marker: 0, to_marker: 4 }, block: 'overlap', swap: null });
  });

  it('마디에 든 컷을 다른 찬 마디 위로 끌면 맞바꾸기 대상이고 한쪽이 짧으면 막는다', () => {
    const slot = { from_marker: 4, to_marker: 8 };
    const pair = doc([cut('y', 0, 50, { slot: { from_marker: 0, to_marker: 4 } }), cut('z', 50, 100, { slot })], true);
    expect(dragTarget(spec(pair, 'y', { frame: 70, room: 400 }))).toMatchObject({ slot, seqIn: 50, end: 100, swap: 'z', block: null });
    expect(dragTarget(spec(pair, 'y', { frame: 70, room: 49 }))).toMatchObject({ swap: 'z', block: 'short' });
    expect(dragTarget(spec(pair, 'y', { frame: 70, room: 400, roomOf: () => 49 }))).toMatchObject({ swap: 'z', block: 'short' });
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

describe('끌기 표: 빈 칸', () => {
  const base = doc([cut('a', 0, 50), cut('b', 300, 350, { track: 3 })], false, [cell('k2', 2, 100, 140), cell('k3', 3, 100, 140), cell('full', 3, 300, 350)]);

  it('어느 영상 트랙이든 포인터가 빈 칸 위면 그 칸에 맞춘다', () => {
    expect(dragTarget(spec(base, 'a', { over: 2, frame: 120, dx: 120 * FREE_PX }))).toMatchObject({ track: 2, cellId: 'k2', seqIn: 100, end: 140, slot: null, block: null });
    expect(dragTarget(spec(base, 'a', { over: 3, frame: 139, dx: 139 * FREE_PX }))).toMatchObject({ track: 3, cellId: 'k3', seqIn: 100, end: 140, block: null });
  });

  it('원본이 칸보다 짧으면 막는다', () => {
    expect(dragTarget(spec(base, 'a', { over: 2, frame: 120, room: 39 }))).toMatchObject({ cellId: 'k2', block: 'short' });
  });

  it('칸이 없는 빈 곳은 자유 놓기이고 다른 칸을 덮으면 막는다', () => {
    expect(dragTarget(spec(base, 'a', { over: 2, frame: 200, dx: 200 * FREE_PX }))).toMatchObject({ track: 2, cellId: null, seqIn: 200, end: 250, block: null });
    expect(dragTarget(spec(base, 'a', { over: 2, frame: 90, dx: 70 * FREE_PX }))).toMatchObject({ cellId: null, block: 'overlap' });
  });
});

describe('끌기 표: 찬 칸 맞바꾸기', () => {
  const base = doc(
    [cut('a', 0, 50, { cell_id: 'k1' }), cut('b', 100, 140, { track: 2, cell_id: 'k2' }), cut('free', 200, 250)],
    false, [cell('k1', 1, 0, 50), cell('k2', 2, 100, 140)],
  );

  it('칸에 든 컷을 다른 찬 칸 위로 끌면 막힘 없이 맞바꾸기 대상이다', () => {
    expect(dragTarget(spec(base, 'a', { over: 2, frame: 120, room: 400, roomOf: () => 400 }))).toMatchObject({ track: 2, cellId: 'k2', seqIn: 100, end: 140, swap: 'b', block: null });
  });

  it('어느 한쪽이 상대 칸을 채우지 못하면 짧음으로 막는다', () => {
    expect(dragTarget(spec(base, 'a', { over: 2, frame: 120, room: 39, roomOf: () => 400 }))).toMatchObject({ swap: 'b', block: 'short' });
    expect(dragTarget(spec(base, 'a', { over: 2, frame: 120, room: 400, roomOf: () => 49 }))).toMatchObject({ swap: 'b', block: 'short' });
  });

  it('칸에 들지 않은 컷을 찬 칸 위로 끌면 막는다', () => {
    expect(dragTarget(spec(base, 'free', { over: 2, frame: 120, dx: -100 * FREE_PX }))).toMatchObject({ cellId: null, swap: null, block: 'overlap' });
  });
});

describe('칸 가장자리 끌기: 스냅 뒤 이웃 경계에서 멈춘다', () => {
  const base = doc([cut('a', 100, 150), cut('far', 78, 90, { track: 2 })], false, [cell('k', 1, 20, 60)]);
  const resize = (edge: 'in' | 'out', frame: number, room: number | null = null) => resizeTarget({ geo: new Geometry(base), cell: base.cells![0], edge, frame, playhead: 5000, room });

  it('다른 트랙 컷의 시작에 붙고 붙은 선을 알린다', () => {
    expect(resize('out', 76)).toEqual({ seqIn: 20, seqOut: 78, snapFrame: 78 });
  });

  it('이웃 컷 너머로 끌어도 이웃 컷의 시작에서 멈춘다', () => {
    expect(resize('out', 130)).toEqual({ seqIn: 20, seqOut: 100, snapFrame: null });
  });

  it('왼쪽 끝은 0 앞으로 가지 않고 원본이 담는 길이를 넘지 않는다', () => {
    expect(resize('in', -30)).toMatchObject({ seqIn: 0, seqOut: 60 });
    expect(resize('out', 95, 55)).toMatchObject({ seqIn: 20, seqOut: 75 });
  });
});

describe('양끝 트림', () => {
  const base = doc([cut('a', 100, 150, { src_in_t: t(4) }), cut('b', 200, 250, { track: 2 })]);
  const trim = (edge: 'in' | 'out', frame: number, rest: Partial<TrimSpec> = {}, from: EditDoc = base, id = 'a') =>
    trimTarget({ geo: new Geometry(from), cut: from.cuts.find((c) => c.id === id)!, edge, frame, playhead: 5000, room: null, ...rest });

  it('6px 안에서 다른 컷 경계에 붙고 스냅 프레임을 알린다', () => {
    expect(trim('out', 198)).toMatchObject({ seqIn: 100, end: 200, delta: 50, snapFrame: 200 });
  });

  it('6px 안에서 재생 위치에 붙는다', () => {
    expect(trim('in', 118, { playhead: 120 })).toMatchObject({ seqIn: 120, end: 150, delta: 20, snapFrame: 120 });
  });

  it('박자 격자가 있으면 자유 컷의 끝도 박자에 붙는다', () => {
    const beat = doc([cut('a', 0, 40, { track: 2 })], true);
    expect(trim('out', 52, {}, beat)).toMatchObject({ end: 50, snapFrame: 50 });
  });

  it('붙을 곳이 6px 밖이면 끈 자리 그대로이고 스냅 프레임이 없다', () => {
    expect(trim('out', 180)).toMatchObject({ end: 180, snapFrame: null });
  });

  it('길이는 1프레임 아래로, 원본 여유 밖으로 나가지 않는다', () => {
    expect(trim('in', 400)).toMatchObject({ seqIn: 149, end: 150 });
    expect(trim('out', 0)).toMatchObject({ seqIn: 100, end: 101 });
    expect(trim('out', 180, { room: 60 })).toMatchObject({ end: 160, snapFrame: null });
    expect(trim('in', 0, {}, doc([cut('a', 100, 150, { src_in_t: t(1) })]))).toMatchObject({ seqIn: 75, delta: -25 });
  });

  it('같은 트랙의 컷과 겹치면 대상이 없다', () => {
    expect(trim('out', 180, {}, doc([cut('a', 100, 150), cut('b', 160, 200)]))).toBeNull();
  });

  it('박자 칸 컷은 박자에 맞추고 그 박자 프레임을 알린다', () => {
    const slotted = doc([cut('a', 0, 50, { slot: { from_marker: 0, to_marker: 4 } })], true);
    expect(trim('out', 62, {}, slotted)).toMatchObject({ slot: { from_marker: 0, to_marker: 5 }, end: 63, snapFrame: 63 });
  });
});
