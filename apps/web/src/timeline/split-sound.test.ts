import { describe, expect, it } from 'vitest';
import { applyOps, checkRevs } from '../../../../packages/edit-doc/src/apply';
import type { AudioClip, Cut, EditDoc } from '../doc/types';
import { splitSound } from './split-sound';
import { syncSounds } from './sync-sound';

const t = (num: number, den = 1) => ({ num, den });
const ctx = { media: () => ({ duration: 60 }), scene: () => undefined, music: () => undefined };
const voiced: Cut = { id: 'c1', rev: 3, media: 'm1', scene: null, src_in_t: t(2), src_out_t: t(6), seq_in: 100, seq_out: 150, speed: 2, track: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, audio: { level_db: -4 } };

function other(id: string, track: string, seqIn: number, seqOut: number): AudioClip {
  return { id, rev: 0, track, media: 'm9', seq_in: seqIn, seq_out: seqOut, src_in_t: t(0), level_db: null, fade_in: 0, fade_out: 0, atempo: 1 };
}
function doc(audio: Partial<EditDoc['audio']> = {}): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: t(25), out_fps: t(25), length: 0 }, markers: { beat_grid: null, list: [] }, cuts: [voiced], cells: [], slates: [], text_slots: {}, texts: {},
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 }, ...audio }, outputs: [], project: { id: 'p1', category: 'c', kind: 'longform', title: '시험', version: 1, hold: false },
  };
}
function split(base: EditDoc) {
  const edit = splitSound(voiced.id);
  const ops = typeof edit === 'function' ? edit(base, { amount: 0, presses: 1 })! : edit;
  expect(checkRevs(base as never, ops as never)).toEqual([]);
  const next = applyOps(base as never, ops as never, ctx).doc as unknown as EditDoc;
  const cut = next.cuts.find((c) => c.id === voiced.id)!;
  return { next, cut, clip: next.audio.clips.find((clip) => clip.media === voiced.media)! };
}

describe('컷 소리 분리', () => {
  it('컷 소리를 끄고 같은 값의 클립을 만들어 컷의 동기 소리가 된다', () => {
    const { next, cut, clip } = split(doc());
    expect(cut.audio).toBeNull();
    expect(clip).toMatchObject({ media: 'm1', seq_in: 100, seq_out: 150, src_in_t: t(2), atempo: 2, level_db: -4, fade_in: 0, fade_out: 0 });
    expect(syncSounds(cut, next.audio.clips, next.sequence.fps).map((found) => found.id)).toEqual([clip.id]);
  });

  it('음악 트랙과 컷 구간이 찬 트랙을 피해 빈 효과음 트랙에 놓는다', () => {
    const base = doc({
      tracks: { music: { kind: 'music', level_db: 0 }, A1: { kind: 'sfx', level_db: 0 }, A2: { kind: 'sfx', level_db: -6 }, A3: { kind: 'sfx', level_db: 0 }, A4: { kind: 'sfx', level_db: 0 } },
      clips: [other('a_busy', 'A1', 140, 200)], mutes: [{ track: 'A3', from: 90, to: 101 }],
    });
    const { next, clip } = split(base);
    expect(clip.track).toBe('A4');
    expect(Object.keys(next.audio.tracks)).toEqual(Object.keys(base.audio.tracks));
  });

  it('맞는 트랙이 없으면 새 효과음 트랙에 놓는다', () => {
    const { next, clip } = split(doc({ tracks: { music: { kind: 'music', level_db: 0 }, A1: { kind: 'sfx', level_db: 0 } }, clips: [other('a_busy', 'A1', 100, 150)] }));
    expect(clip.track).toBe('A2');
    expect(next.audio.tracks.A2).toEqual({ kind: 'sfx', level_db: 0 });
  });
});
