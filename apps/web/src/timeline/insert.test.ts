import { describe, expect, it } from 'vitest';
import { applyOps } from '../../../../packages/edit-doc/src/apply';
import type { Cut, EditDoc, Op, Scene } from '../doc/types';
import type { LibraryItem } from '../api';
import { binFiles, fileScenes } from './drawer';
import { Geometry } from './layout';
import { insertScene } from './ops';

const t = (num: number, den = 1) => ({ num, den });
const scene = (id: string, media: string, from: number, to: number, label: string | null = null): Scene =>
  ({ id, media, rev: 0, in_t: t(from), out_t: t(to), label, tags: [], by: 'test', clip_key: null, thumb_key: null, detected_by: null });
const added = scene('s_new', 'm1', 10, 13);

function cut(id: string, seqIn: number, seqOut: number, rest: Partial<Cut> = {}): Cut {
  return { id, rev: 0, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(seqOut - seqIn, 25), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...rest };
}
function doc(cuts: Cut[], grid = false): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1080, h: 1920, fps: t(25), length: 0 }, markers: { beat_grid: grid ? { bpm: 120, offset_frame: 0, bars: 4, source: null } : null, list: [] }, cuts, slates: [], text_slots: {}, texts: {},
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], project: { id: 'p1', category: 'c', kind: 'ssy_shorts', title: '시험', version: 1, hold: false },
  };
}
function insert(base: EditDoc, anchor: string) {
  const { id, ops } = insertScene(new Geometry(base), base.cuts.find((c) => c.id === anchor)!, added, 60);
  const ctx = { media: () => ({ duration: 60 }), scene: () => added, music: () => undefined };
  const next = applyOps(base as never, ops as Op[] as never, ctx).doc.cuts;
  return { cut: next.find((c) => c.id === id)!, of: (other: string) => next.find((c) => c.id === other)! };
}

describe('장면 넣기', () => {
  it.each([1, 2])('고른 컷 바로 뒤에 같은 트랙(%i)으로 넣고 뒤 컷을 그 길이만큼 민다', (track) => {
    const base = doc([cut('a', 0, 50, { track }), cut('b', 50, 100, { track }), cut('c', 100, 150, { track })]);
    const result = insert(base, 'b');
    expect(result.cut).toMatchObject({ seq_in: 100, seq_out: 175, track, scene: 's_new' });
    expect(result.of('b')).toMatchObject({ seq_in: 50, seq_out: 100 });
    expect(result.of('c')).toMatchObject({ seq_in: 175, seq_out: 225 });
  });

  it('박자 격자에서는 고른 컷 뒤 첫 빈 칸에 넣고, 내용 끝 뒤의 빈 칸도 칸으로 센다', () => {
    const slot = (bar: number) => ({ slot: { from_marker: (bar - 1) * 4, to_marker: bar * 4 } });
    const base = doc([cut('one', 0, 50, slot(1)), cut('two', 50, 100, slot(2)), cut('four', 150, 200, slot(4))], true);
    expect(insert(base, 'one').cut).toMatchObject({ seq_in: 100, seq_out: 150, slot: { from_marker: 8, to_marker: 12 } });
    expect(insert(base, 'four').cut).toMatchObject({ seq_in: 200, seq_out: 250, slot: { from_marker: 16, to_marker: 20 } });
  });
});

const file = (id: string, name: string, added_at: number): LibraryItem => ({
  id, project_id: 'p', name, kind: 'video', size: 1, status: 'ready', uploaded_by: 'test', sha256: null, probe: null, proxy: null, thumbs: null, music: null, created_at: null,
  added_by: 'test', added_at, used: false, poster_url: null,
});

describe('파일 서랍 거르기', () => {
  const files = [file('m1', '필드 촬영', 1), file('m2', '보스전', 2), file('m3', '마을', 3)];
  const scenes = [scene('late', 'm2', 8, 9, '보스 돌진'), scene('other', 'm1', 0, 1, '보스 등장'), scene('early', 'm2', 2, 3, '마을 산책'), scene('mid', 'm2', 5, 6, '보스 등장')];
  const filter = { text: '', sort: 'recent' as const, fit: null };

  it('파일 이름과 씬 이름으로 찾고 최근 담은 순으로 늘어놓는다', () => {
    expect(binFiles(files, scenes, filter).map((f) => f.id)).toEqual(['m3', 'm2', 'm1']);
    expect(binFiles(files, scenes, { ...filter, text: '보스' }).map((f) => f.id)).toEqual(['m2', 'm1']);
    expect(binFiles(files, scenes, { ...filter, text: '보스', sort: 'name' }).map((f) => f.id)).toEqual(['m2', 'm1']);
  });

  it('고른 파일의 씬은 원본 시간 순으로 남는다', () => {
    expect(fileScenes(scenes, 'm2').map((s) => s.id)).toEqual(['early', 'mid', 'late']);
  });
});
