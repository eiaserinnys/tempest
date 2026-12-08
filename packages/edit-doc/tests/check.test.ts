import { describe, expect, it } from 'vitest';
import { editDoc, type EditDoc } from '@tempest/contracts';
import { checkDoc } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const FPS = t(10);

const cut = (seqIn: number, seqOut: number, sound = true) => ({
  id: `c${seqIn}`, rev: 1, media: 'm', scene: null, src_in_t: t(0), src_out_t: t(1), seq_in: seqIn, seq_out: seqOut, speed: 1, origin: 'new', slot: null,
  motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, audio: sound ? { level_db: 0 } : null,
});
const cue = (id: string, seqIn: number, seqOut: number, extra: object = {}) => ({ id, rev: 1, seq_in: seqIn, seq_out: seqOut, text: '자막', slot: null, ...extra });
const docWith = (extra: object = {}): EditDoc => editDoc.parse({
  schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: FPS, out_fps: FPS, length: 0 }, markers: { beat_grid: null, list: [] },
  cuts: [cut(0, 100)], slates: [], text_slots: {}, texts: {},
  audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], ...extra,
});
const codes = (doc: EditDoc) => checkDoc(doc).map((warning) => warning.code);

describe('checkDoc', () => {
  it('덮이지 않은 0.5초 이상 구간에 blank_span을 낸다', () => {
    expect(checkDoc(docWith({ cuts: [cut(0, 20), cut(25, 100)] }))).toEqual([
      { code: 'blank_span', severity: 'warning', time: 2, frame: 20, end_time: 2.5, end_frame: 25, target: { kind: 'sequence' }, message: expect.any(String) },
    ]);
  });
  it('읽을 시간보다 짧게 보이는 자막에 line_unread를 낸다', () => {
    const doc = docWith({ texts: { KO: [cue('short', 10, 14, { text: '네 어절 짜리 자막' }), cue('last', 50, 90)] } });
    expect(checkDoc(doc)).toEqual([
      { code: 'line_unread', severity: 'warning', time: 1, frame: 10, end_time: 1.4, end_frame: 14, target: { kind: 'text', id: 'short', lang: 'KO' }, message: expect.any(String) },
    ]);
  });
  it('바닥보다 작은 글자에 text_below_floor를 낸다', () => {
    expect(codes(docWith({ texts: { KO: [cue('a', 0, 40, { size: 20 })] } }))).toEqual(['text_below_floor']);
  });
  it('가운데 80% 상자 밖 기준점에 outside_safe_zone을 낸다', () => {
    expect(codes(docWith({ texts: { KO: [cue('a', 0, 40, { pos: [960, 1050] })] } }))).toEqual(['outside_safe_zone']);
  });
  it('소리원이 없는 15초 초과 구간에 film_silent를 낸다', () => {
    expect(checkDoc(docWith({ cuts: [cut(0, 200, false)] }))).toMatchObject([{ code: 'film_silent', frame: 0, end_frame: 200, end_time: 20 }]);
  });
  it('같은 자리에 겹치는 두 큐는 뒤에 시작한 큐에 cue_overlap을 낸다', () => {
    const doc = docWith({ texts: { KO: [cue('late', 20, 60), cue('early', 0, 40)] } });
    expect(checkDoc(doc)).toMatchObject([{ code: 'cue_overlap', frame: 20, end_frame: 40, target: { kind: 'text', id: 'late', lang: 'KO' } }]);
  });
});

describe('checkDoc 오탐 방지', () => {
  it('기본 caption 슬롯 자막은 outside_safe_zone이 아니다', () => {
    expect(codes(docWith({ texts: { KO: [cue('a', 0, 40)] } }))).toEqual([]);
  });
  it('같은 시각, 같은 슬롯이라도 기준점이 다른 두 줄 제목은 cue_overlap이 아니다', () => {
    const line = (id: string, y: number) => cue(id, 0, 40, { slot: 'prproj_Font', pos: [960, y], size: 80, layer: 1 });
    expect(codes(docWith({ texts: { KO: [line('a', 500), line('b', 600)] } }))).toEqual([]);
  });
  it('컷 소리만 있는 20초 영상은 film_silent가 아니다', () => {
    expect(codes(docWith({ cuts: [cut(0, 200)] }))).toEqual([]);
  });
  it('2어절 0.4초 큐는 line_unread가 아니고 4어절 0.4초 큐는 line_unread다', () => {
    const doc = (text: string) => docWith({ texts: { KO: [cue('a', 0, 4, { text }), cue('last', 50, 90)] } });
    expect(codes(doc('두 어절'))).toEqual([]);
    expect(codes(doc('이건 네 어절 자막'))).toEqual(['line_unread']);
  });
  it('슬레이트가 그려지는 구간은 blank_span이 아니다', () => {
    const doc = docWith({
      cuts: [cut(0, 20), cut(40, 100)], markers: { beat_grid: { bpm: 60, offset_frame: 0, bars: 4, source: null }, list: [] },
      slates: [{ id: 's', rev: 1, bg: 'black', slot: { from_marker: 2, to_marker: 4 }, text: {}, preset: 'plain' }],
    });
    expect(codes(doc)).toEqual([]);
  });
  it('1080p에서 28px 큐는 text_below_floor가 아니고 27px 큐는 text_below_floor다', () => {
    const doc = (size: number) => docWith({ texts: { KO: [cue('a', 0, 40, { size })] } });
    expect(codes(doc(28))).toEqual([]);
    expect(codes(doc(27))).toEqual(['text_below_floor']);
  });
});
