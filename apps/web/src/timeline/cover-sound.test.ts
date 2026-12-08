import { describe, expect, it } from 'vitest';
import { applyOps, checkRevs } from '../../../../packages/edit-doc/src/apply';
import type { AudioClip, Cell, Cut, EditDoc, Op } from '../doc/types';
import { withCover } from './cover-sound';
import { Geometry } from './layout';
import { dropPiece, filePiece, SHORT, withSound } from './ops';

const t = (num: number, den = 1) => ({ num, den });
const fps = t(60000, 1001);
const ctx = { media: () => ({ duration: 60 }), scene: () => undefined, music: () => undefined };
const threeFramesLate = t(3003, 60000);

function cut(id: string, seqIn: number, seqOut: number, rest: Partial<Cut> = {}): Cut {
  return { id, rev: 3, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t((seqOut - seqIn) * 1001, 60000), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'prproj', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, audio: null, ...rest };
}
function sound(id: string, track: string, seqIn: number, seqOut: number, rest: Partial<AudioClip> = {}): AudioClip {
  return { id, rev: 2, track, media: 'm1', seq_in: seqIn, seq_out: seqOut, src_in_t: threeFramesLate, level_db: -6, fade_in: 0, fade_out: 0, atempo: 1, ...rest };
}
const cell: Cell = { id: 'k', rev: 0, track: 2, seq_in: 0, seq_out: 120, origin: 'manual' };

function put(cuts: Cut[], clips: AudioClip[]) {
  const base: EditDoc = {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps, out_fps: fps, length: 0 }, markers: { beat_grid: null, list: [] }, cuts, cells: [cell], slates: [], text_slots: {}, texts: {},
    audio: { tracks: { music: { kind: 'music', level_db: 0 }, A1: { kind: 'sfx', level_db: 0 } }, clips, mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], project: { id: 'p1', category: 'c', kind: 'longform', title: '시험', version: 1, hold: false },
  };
  const placed = withSound(dropPiece(new Geometry(base), filePiece('m2', 60), cell, 60), true);
  if (placed === SHORT) throw new Error('짧다는 결과가 나왔습니다');
  const edit = withCover(placed.ops);
  const ops: Op[] = typeof edit === 'function' ? edit(base, { amount: 0, presses: 1 })! : edit;
  expect(checkRevs(base as never, ops as never)).toEqual([]);
  const next = applyOps(base as never, ops as never, ctx).doc as unknown as EditDoc;
  const audioOf = (id: string) => next.cuts.find((c) => c.id === id)!.audio;
  return { audioOf, fresh: audioOf(placed.id), clips: next.audio.clips.map((clip) => clip.id) };
}

describe('위 트랙에 넣어 덮은 컷의 소리', () => {
  it('전부 덮인 가져온 컷의 어긋난 소리 클립을 지우고 새 컷은 원본 소리로 둔다', () => {
    const result = put([cut('under', 0, 120)], [sound('a_under', 'A1', 0, 120)]);
    expect(result.clips).toEqual([]);
    expect(result.fresh).toEqual({ level_db: 0 });
  });

  it('전부 덮인 컷의 켜진 원본 소리를 끈다', () => {
    expect(put([cut('under', 30, 90, { audio: { level_db: -3 } })], []).audioOf('under')).toBeNull();
  });

  it('일부만 덮인 컷의 클립, 보이는 컷과 함께 잡히는 클립, 음악 트랙 클립은 남긴다', () => {
    const partly = cut('partly', 100, 200, { media: 'm3', audio: { level_db: 0 } });
    const seen = cut('seen', 120, 240, { src_in_t: t(120 * 1001, 60000), src_out_t: t(240 * 1001, 60000) });
    const result = put([cut('under', 0, 100), partly, seen], [
      sound('a_partly', 'A1', 100, 200, { media: 'm3' }), sound('a_shared', 'A1', 0, 240), sound('a_song', 'music', 0, 100),
    ]);
    expect(result.clips).toEqual(['a_partly', 'a_shared', 'a_song']);
    expect(result.audioOf('partly')).toEqual({ level_db: 0 });
  });
});
