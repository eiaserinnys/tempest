import { describe, expect, it } from 'vitest';
import { applyOps, checkRevs } from '../../../../packages/edit-doc/src/apply';
import type { AudioClip, Cell, Cut, EditDoc, Op, Scene } from '../doc/types';
import { Geometry } from './layout';
import { filePiece, SHORT, scenePiece, type Piece } from './ops';
import { replaceCut, swapCuts } from './replace';

const t = (num: number, den = 1) => ({ num, den });
const added: Scene = { id: 's_new', media: 'm2', rev: 0, in_t: t(10), out_t: t(13), label: null, tags: [], by: 'test', clip_key: null, thumb_key: null, detected_by: null, liked: false };
const DURATION = 60;
const ctx = { media: () => ({ duration: DURATION }), scene: () => added, music: () => undefined };

function cut(id: string, seqIn: number, seqOut: number, rest: Partial<Cut> = {}): Cut {
  return { id, rev: 3, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(seqOut - seqIn, 25), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...rest };
}
const cell = (id: string, track: number, seqIn: number, seqOut: number): Cell => ({ id, rev: 0, track, seq_in: seqIn, seq_out: seqOut, origin: 'manual' });
function doc(cuts: Cut[], cells: Cell[] = [], grid = false): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: t(25), out_fps: t(25), length: 0 }, markers: { beat_grid: grid ? { bpm: 120, offset_frame: 0, bars: 4, source: null } : null, list: [] }, cuts, cells, slates: [], text_slots: {}, texts: {},
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], project: { id: 'p1', category: 'c', kind: 'longform', title: '시험', version: 1, hold: false },
  };
}
function run(base: EditDoc, ops: Op[]) {
  expect(checkRevs(base as never, ops as never)).toEqual([]);
  return applyOps(base as never, ops as never, ctx).doc.cuts as unknown as Cut[];
}
function replaced(base: EditDoc, id: string, piece: Piece, sound = false) {
  const placed = replaceCut(new Geometry(base), base.cuts.find((c) => c.id === id)!, piece, DURATION, sound, false);
  if (placed === SHORT) throw new Error('짧다는 결과가 나왔습니다');
  const cuts = run(base, placed.edit(base)!);
  return { cuts, id: placed.id, made: cuts.find((c) => c.id === placed.id)! };
}
const dressed = { dissolve_in: 5, dissolve_out: 7, opacity: 0.4 };

describe('찬 칸에 다른 컷 놓기', () => {
  it('씬을 찬 칸에 놓으면 옛 컷이 없고 같은 칸에 새 컷이 전환과 불투명도를 잇는다', () => {
    const base = doc([cut('old', 100, 150, { track: 2, cell_id: 'k', ...dressed })], [cell('k', 2, 100, 150)]);
    const result = replaced(base, 'old', scenePiece(added), true);
    expect(result.cuts.map((c) => c.id)).toEqual([result.id]);
    expect(result.made).toMatchObject({ cell_id: 'k', track: 2, scene: 's_new', media: 'm2', seq_in: 100, seq_out: 150, audio: { level_db: 0 }, ...dressed });
  });

  it('파일을 찬 칸에 놓고 옛 컷이 기본값이면 지우기와 넣기만 담는다', () => {
    const base = doc([cut('old', 0, 50, { cell_id: 'k' })], [cell('k', 1, 0, 50)]);
    const placed = replaceCut(new Geometry(base), base.cuts[0], filePiece('m2', DURATION), DURATION, false, false);
    if (placed === SHORT) throw new Error('짧다는 결과가 나왔습니다');
    const ops = placed.edit(base)!;
    expect(ops.map((op) => op.op)).toEqual(['cut.remove', 'cut.add']);
    expect(run(base, ops)).toMatchObject([{ id: placed.id, media: 'm2', cell_id: 'k' }]);
  });

  it('찬 마디에 놓으면 같은 마디에 새 컷이 들어간다', () => {
    const slot = { from_marker: 4, to_marker: 8 };
    const base = doc([cut('old', 50, 100, { slot, ...dressed })], [], true);
    const result = replaced(base, 'old', scenePiece(added));
    expect(result.cuts.map((c) => c.id)).toEqual([result.id]);
    expect(result.made).toMatchObject({ slot, scene: 's_new', seq_in: 50, seq_out: 100, ...dressed });
  });

  it('원본이 칸이나 마디를 채우지 못하면 아무것도 만들지 않는다', () => {
    const inCell = doc([cut('old', 0, 100, { cell_id: 'k' })], [cell('k', 1, 0, 100)]);
    const inBar = doc([cut('old', 0, 100, { slot: { from_marker: 0, to_marker: 8 } })], [], true);
    for (const base of [inCell, inBar]) {
      expect(replaceCut(new Geometry(base), base.cuts[0], scenePiece(added), 12, false, false)).toBe(SHORT);
      expect(replaceCut(new Geometry(base), base.cuts[0], filePiece('m2', 3), 3, false, false)).toBe(SHORT);
    }
  });
});

function sound(id: string, track: string, seqIn: number, seqOut: number, rest: Partial<AudioClip> = {}): AudioClip {
  return { id, rev: 2, track, media: 'm1', seq_in: seqIn, seq_out: seqOut, src_in_t: t(0), level_db: -6, fade_in: 0, fade_out: 0, atempo: 1, ...rest };
}

describe('찬 칸의 컷을 바꿀 때 소리', () => {
  const docked = (rest: Partial<Cut> = {}) => cut('old', 0, 50, { cell_id: 'k', audio: null, ...rest });
  function swapped(old: Cut, clips: AudioClip[] = [], { others = [] as Cut[], fresh = true, before = true } = {}) {
    const base = doc([old, ...others], [cell('k', 1, 0, 50)]);
    base.audio.tracks = { music: { kind: 'music', level_db: 0 }, A1: { kind: 'sfx', level_db: 0 } };
    base.audio.clips = clips;
    const placed = replaceCut(new Geometry(base), old, filePiece('m2', DURATION), DURATION, fresh, before);
    if (placed === SHORT) throw new Error('짧다는 결과가 나왔습니다');
    const ops = placed.edit(base)!;
    expect(checkRevs(base as never, ops as never)).toEqual([]);
    const next = applyOps(base as never, ops as never, ctx).doc as unknown as EditDoc;
    return { audio: next.cuts.find((c) => c.id === placed.id)!.audio, clips: next.audio.clips.map((clip) => clip.id) };
  }

  it('가져온 컷을 바꾸면 옛 동기 클립이 없고 새 컷이 그 음량을 잇는다', () => {
    expect(swapped(docked(), [sound('a_old', 'A1', 0, 50)])).toEqual({ audio: { level_db: -6 }, clips: [] });
  });

  it('소리가 켜진 옛 컷의 음량을 새 컷이 잇는다', () => {
    expect(swapped(docked({ audio: { level_db: -3 } })).audio).toEqual({ level_db: -3 });
  });

  it('사용자가 끈 컷을 바꾸면 새 컷도 꺼져 있다', () => {
    expect(swapped(docked()).audio).toBeNull();
  });

  it('이웃 컷과 함께 잡히는 클립과 음악 트랙 클립은 남긴다', () => {
    const neighbor = cut('next', 50, 100, { src_in_t: t(2), src_out_t: t(4), audio: null });
    expect(swapped(docked(), [sound('a_shared', 'A1', 0, 100), sound('a_song', 'music', 0, 50)], { others: [neighbor] }).clips).toEqual(['a_shared', 'a_song']);
  });

  it('새 원본에 소리가 없으면 새 컷은 꺼져 있다', () => {
    expect(swapped(docked({ audio: { level_db: -3 } }), [], { fresh: false }).audio).toBeNull();
  });
});

describe('찬 칸끼리 맞바꾸기', () => {
  it('두 컷의 id와 속성은 그대로이고 칸이 서로 바뀐다', () => {
    const base = doc(
      [cut('a', 0, 50, { cell_id: 'k1', ...dressed }), cut('b', 100, 200, { track: 2, cell_id: 'k2', media: 'm2' })],
      [cell('k1', 1, 0, 50), cell('k2', 2, 100, 200)],
    );
    const cuts = run(base, swapCuts('a', 'b')(base)!);
    expect(cuts.find((c) => c.id === 'a')).toMatchObject({ cell_id: 'k2', track: 2, seq_in: 100, seq_out: 200, media: 'm1', ...dressed });
    expect(cuts.find((c) => c.id === 'b')).toMatchObject({ cell_id: 'k1', track: 1, seq_in: 0, seq_out: 50, media: 'm2' });
  });

  it('마디에 든 컷끼리는 마디가 서로 바뀐다', () => {
    const first = { from_marker: 0, to_marker: 4 }; const second = { from_marker: 4, to_marker: 8 };
    const base = doc([cut('a', 0, 50, { slot: first }), cut('b', 50, 100, { slot: second })], [], true);
    const cuts = run(base, swapCuts('a', 'b')(base)!);
    expect(cuts.find((c) => c.id === 'a')).toMatchObject({ slot: second, seq_in: 50, seq_out: 100 });
    expect(cuts.find((c) => c.id === 'b')).toMatchObject({ slot: first, seq_in: 0, seq_out: 50 });
  });
});
