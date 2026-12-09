import { describe, expect, it } from 'vitest';
import { applyOps } from '../../../../packages/edit-doc/src/apply';
import type { AudioClip, Cell, Cut, EditDoc, Op, Slate } from '../doc/types';
import { dragTo, dropPress, trackStep, type DragState, type Env } from './element-kinds';
import { Geometry } from './layout';

const t = (num: number, den = 1) => ({ num, den });
const FPS = 25;
const PLAY_FAR = 9000;
const SOURCE_SECONDS = 60;

const cut = (id: string, track: number, seqIn: number, seqOut: number): Cut => ({
  id, rev: 0, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(seqOut - seqIn, FPS), seq_in: seqIn, seq_out: seqOut, speed: 1, track, origin: 'new',
  slot: null, cell_id: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0,
});
const clip = (id: string, track: string, seqIn: number, seqOut: number): AudioClip => ({
  id, rev: 0, track, media: 'm2', seq_in: seqIn, seq_out: seqOut, src_in_t: t(2), level_db: null, fade_in: 0, fade_out: 0, atempo: 1,
});
const cell = (id: string, track: number, seqIn: number, seqOut: number): Cell => ({ id, rev: 0, track, seq_in: seqIn, seq_out: seqOut, origin: 'manual' });
const cue = (id: string, seqIn: number, seqOut: number) => ({ id, rev: 0, seq_in: seqIn, seq_out: seqOut, text: id, slot: null, pos: null, size: null, color: null });
const slate = (id: string, from: number, to: number): Slate => ({ id, rev: 0, bg: 'black', slot: { from_marker: from, to_marker: to }, text: {}, preset: 'slate' });

type Parts = { cuts?: Cut[]; cells?: Cell[]; clips?: AudioClip[]; slates?: Slate[]; texts?: EditDoc['texts']; grid?: boolean; videoTracks?: number; order?: string[] };

function doc({ cuts = [], cells = [], clips = [], slates = [], texts = {}, grid = false, videoTracks, order }: Parts): EditDoc {
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: t(FPS), out_fps: t(FPS), length: 0 },
    markers: { beat_grid: grid ? { bpm: 120, offset_frame: 0, bars: 4, source: null } : null, list: [] },
    cuts, cells, slates, video_tracks: videoTracks, text_slots: {}, texts,
    audio: { tracks: { music: { kind: 'music', level_db: 0 }, sfx: { kind: 'sfx', level_db: 0 }, voice: { kind: 'narration', level_db: 0 } }, clips, mutes: [], target: { lufs: -14, tp: -1.5 }, order: order ?? ['music', 'sfx', 'voice'] },
    outputs: [], project: { id: 'p1', category: 'c', kind: 'longform', title: '시험', version: 1, hold: false },
  };
}

const context = { media: () => ({ duration: SOURCE_SECONDS }), scene: () => undefined, music: () => undefined };
const applied = (base: EditDoc, ops: Op[]) => applyOps(base as never, ops as never, context as never).doc as unknown as EditDoc;
const envOf = (base: EditDoc): Env => ({ geo: new Geometry(base), playhead: PLAY_FAR, room: () => null, duration: () => SOURCE_SECONDS });

function dragged(base: EditDoc, id: string, frames: number, rest: Partial<DragState> = {}) {
  const env = envOf(base);
  const state: DragState = { id, mode: 'move', dx: frames * env.geo.pxPerFrame(), frame: 0, over: null, shift: false, ...rest };
  const press = dropPress(env, state);
  if (!press) return null;
  const [change, options] = press;
  const ops = typeof change === 'function' ? change(base, { amount: options.amount ?? 0, presses: 1 }) : change;
  return ops?.length ? { ops, doc: applied(base, ops), target: dragTo(env, state) } : null;
}

const clipIn = (base: EditDoc, id: string) => base.audio.clips.find((one) => one.id === id)!;
const cutIn = (base: EditDoc, id: string) => base.cuts.find((one) => one.id === id)!;

describe('오디오 클립 트랙 이동', () => {
  const base = doc({ clips: [clip('a1', 'sfx', 100, 200)], texts: { KO: [cue('k0', 700, 750)] }, videoTracks: 2 });

  it('다른 오디오 트랙으로 끌면 그 트랙에 놓이고 길이가 그대로다', () => {
    const result = dragged(base, 'a1', 0, { over: 'voice' })!;
    expect(clipIn(result.doc, 'a1')).toMatchObject({ track: 'voice', seq_in: 100, seq_out: 200 });
  });

  it('비디오 줄이나 자막 줄을 목표로 주면 op가 없다', () => {
    expect(dragged(base, 'a1', 40, { over: 2 })).toBeNull();
    expect(dragged(base, 'a1', 40, { over: 'KO' })).toBeNull();
  });

  it('새 트랙 띠에 놓으면 원래 트랙과 같은 kind의 새 오디오 트랙이 생긴다', () => {
    const result = dragged(base, 'a1', 0, { over: 'new' })!;
    const track = clipIn(result.doc, 'a1').track;
    expect(Object.keys(base.audio.tracks)).not.toContain(track);
    expect(result.doc.audio.tracks[track]).toEqual({ kind: 'sfx', level_db: 0 });
    expect(result.doc.audio.order).toEqual(['music', 'sfx', 'voice', track]);
    expect(clipIn(result.doc, 'a1')).toMatchObject({ seq_in: 100, seq_out: 200 });
  });
});

describe('Alt+위아래 트랙 이동', () => {
  const base = doc({ cuts: [cut('low', 1, 0, 50), cut('high', 2, 100, 150)], clips: [clip('a1', 'sfx', 100, 200)], order: ['sfx', 'music', 'voice'] });
  const stepped = (from: EditDoc, id: string, direction: 'up' | 'down') => {
    const ops = trackStep(from, id, direction);
    return ops ? applied(from, ops) : null;
  };

  it('컷의 위는 번호가 하나 큰 트랙이다', () => {
    expect(cutIn(stepped(base, 'low', 'up')!, 'low')).toMatchObject({ track: 2, seq_in: 0, seq_out: 50 });
    expect(cutIn(stepped(base, 'high', 'down')!, 'high')).toMatchObject({ track: 1, seq_in: 100 });
  });

  it('오디오의 위는 audio.order 앞쪽 트랙이다', () => {
    const first = doc({ clips: [clip('a1', 'music', 100, 200)], order: ['sfx', 'music', 'voice'] });
    expect(clipIn(stepped(first, 'a1', 'up')!, 'a1').track).toBe('sfx');
    expect(clipIn(stepped(first, 'a1', 'down')!, 'a1').track).toBe('voice');
  });

  it('끝 줄이면 op가 없다', () => {
    expect(trackStep(base, 'high', 'up')).toBeNull();
    expect(trackStep(base, 'low', 'down')).toBeNull();
    expect(trackStep(base, 'a1', 'up')).toBeNull();
  });

  it('겹치는 컷은 거절한다', () => {
    const crowded = doc({ cuts: [cut('low', 1, 0, 50), cut('high', 2, 20, 80)] });
    expect(trackStep(crowded, 'low', 'up')).toBeNull();
  });
});

describe('가로 이동과 트림', () => {
  it('오디오 앞 트림은 seq_in과 src_in_t가 같은 만큼 바뀐다', () => {
    const base = doc({ clips: [clip('a1', 'sfx', 100, 200)] });
    const result = dragged(base, 'a1', 25, { mode: 'in' })!;
    const after = clipIn(result.doc, 'a1');
    expect(after).toMatchObject({ seq_in: 125, seq_out: 200 });
    expect(after.src_in_t.num / after.src_in_t.den).toBeCloseTo(3);
  });

  it('슬레이트 가로 이동과 트림은 slot 마커를 바꾼다', () => {
    const base = doc({ slates: [slate('s1', 0, 4)], grid: true });
    const beat = new Geometry(base).beatFrame(1);
    expect(dragged(base, 's1', 4 * beat)!.doc.slates[0].slot).toEqual({ from_marker: 4, to_marker: 8 });
    expect(dragged(base, 's1', 2 * beat, { mode: 'out' })!.doc.slates[0].slot).toEqual({ from_marker: 0, to_marker: 6 });
    expect(dragged(base, 's1', 2 * beat, { mode: 'in' })!.doc.slates[0].slot).toEqual({ from_marker: 2, to_marker: 4 });
  });

  it('빈 칸 가로 이동은 길이를 지킨다', () => {
    const base = doc({ cells: [cell('k1', 2, 300, 340)] });
    expect(dragged(base, 'k1', 60)!.doc.cells[0]).toMatchObject({ track: 2, seq_in: 360, seq_out: 400 });
  });
});

describe('스냅과 자막 줄', () => {
  const base = doc({ cuts: [cut('c1', 1, 0, 50)], texts: { KO: [cue('k0', 300, 360)], EN: [cue('e0', 600, 660)] } });

  it('컷 끌기 목표는 KO가 아닌 언어의 자막 경계에도 붙는다', () => {
    const env = envOf(base);
    const to = (frames: number) => dragTo(env, { id: 'c1', mode: 'move', dx: frames * env.geo.pxPerFrame(), frame: frames, over: 1, shift: false });
    expect(to(662)).toMatchObject({ seqIn: 660, snapFrame: 660 });
    expect(to(548)).toMatchObject({ end: 600, snapFrame: 600 });
    expect(to(362)).toMatchObject({ seqIn: 360, snapFrame: 360 });
  });

  it('자막 큐를 다른 언어 줄로 끌어도 언어가 바뀌지 않는다', () => {
    const result = dragged(base, 'k0', 40, { over: 'EN' })!;
    expect(result.doc.texts.KO).toMatchObject([{ id: 'k0', seq_in: 340, seq_out: 400 }]);
    expect(result.doc.texts.EN).toMatchObject([{ id: 'e0' }]);
    expect(result.target).toMatchObject({ track: 'KO' });
  });
});
