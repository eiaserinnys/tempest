import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { editDoc, type EditDoc } from '@tempest/contracts';
import { gridFrame, layoutPreset, slateImages, titleImages, writeXmeml, type XmemlSource } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const FPS = { num: 60000, den: 1001 };
const TICKS = 254016000000;
const frame = (n: number) => t(n * 1001, 60000);

const sources: Record<string, XmemlSource> = {
  m1: { name: 'boss rush.mp4', kind: 'video', duration: 30, width: 1920, height: 1080, fps_num: 60000, fps_den: 1001, has_audio: true, sample_rate: 48000 },
  m4: { name: 'portrait 한글.mp4', kind: 'video', duration: 20, width: 1080, height: 1920, fps_num: 60000, fps_den: 1001, has_audio: false, sample_rate: null },
  m3: { name: 'theme.wav', kind: 'audio', duration: 60, width: null, height: null, fps_num: null, fps_den: null, has_audio: true, sample_rate: 48000 },
};

function compose(): EditDoc {
  const cut = (id: string, media: string, inFrame: number, length: number, seqIn: number, extra: object = {}) => ({
    id, rev: 0, media, scene: null, src_in_t: frame(inFrame), src_out_t: frame(inFrame + length), seq_in: seqIn, seq_out: seqIn + length, speed: 1, track: 1,
    origin: 'manual', slot: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...extra,
  });
  const layout = layoutPreset('split2', { w: 1080, h: 1920 });
  layout.panels[1] = { ...layout.panels[1], media: 'm4' };
  return editDoc.parse({
    schema: 'edit/3', sequence: { w: 1080, h: 1920, fps: FPS, out_fps: FPS, length: 0 },
    markers: { beat_grid: { bpm: 120, offset_frame: 0, bars: 4, source: null }, list: [] },
    cuts: [
      cut('plain', 'm1', 0, 120, 0),
      cut('slipped', 'm1', 300, 120, 120),
      cut('double', 'm1', 0, 120, 240, { seq_out: 300, speed: 2, src_out_t: frame(120) }),
      cut('layout', 'm1', 0, 60, 300, { layout }),
      cut('sound', 'm1', 0, 60, 360, { audio: { level_db: -3 } }),
    ],
    slates: [
      { id: 's1', rev: 0, bg: '#112233', slot: { from_marker: 0, to_marker: 2 }, text: { KO: '오프닝', EN: 'Opening' }, preset: 'slate' },
      { id: 's2', rev: 0, bg: 'black', slot: { from_marker: 6, to_marker: 8 }, text: { KO: '끝', EN: 'The End' }, preset: 'slate' },
      { id: 's3', rev: 0, bg: 'black', slot: { from_marker: 4, to_marker: 4 }, text: { KO: '빈 구간', EN: 'Empty' }, preset: 'slate' },
    ],
    text_slots: {}, texts: {},
    audio: {
      tracks: { A1: { kind: 'music', level_db: -2 }, A2: { kind: 'music', level_db: 0 } },
      clips: [
        { id: 'a1', rev: 0, track: 'A1', media: 'm3', seq_in: 30, seq_out: 330, src_in_t: t(1), level_db: -4, fade_in: 30, fade_out: 15, atempo: 1 },
        { id: 'a2', rev: 0, track: 'A2', media: 'm3', seq_in: 0, seq_out: 60, src_in_t: t(0), level_db: null, fade_in: 0, fade_out: 0, atempo: 1, muted: true },
      ],
      mutes: [], target: { lufs: -14, tp: -1.5 },
    },
    outputs: [{ name: 'ko', rev: 0, lang: 'KO', w: 1080, h: 1920, preset: 'final', for: 'test' }],
  }) as EditDoc;
}

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false,
  isArray: (name) => ['track', 'clipitem', 'transitionitem', 'filter', 'link', 'parameter', 'keyframe'].includes(name),
});
type Node = Record<string, any>;
const build = () => {
  const doc = compose();
  const xml = writeXmeml(doc, { name: '테스트 프로젝트', sources });
  return { doc, xml, root: parser.parse(xml).xmeml as Node };
};
const filterOf = (item: Node, name: string) => (item.filter ?? []).map((f: Node) => f.effect).find((e: Node) => e.name === name);
const param = (effect: Node, id: string) => (effect.parameter as Node[]).find((p) => p.parameterid === id)!.value;
const num = (value: unknown) => Number(value);

describe('Premiere xmeml 작성', () => {
  const { doc, xml, root } = build();
  const video: Node[] = root.sequence.media.video.track;
  const audio: Node[] = root.sequence.media.audio.track;

  it('시퀀스 비율과 크기, 길이를 쓴다', () => {
    expect(root['@_version']).toBe('4');
    expect(root.sequence.rate).toEqual({ timebase: '60', ntsc: 'TRUE' });
    const format = root.sequence.media.video.format.samplecharacteristics;
    expect([format.width, format.height]).toEqual(['1080', '1920']);
    expect(format.rate).toEqual({ timebase: '60', ntsc: 'TRUE' });
    expect(root.sequence.media.audio.format.samplecharacteristics.samplerate).toBe('48000');
    expect(root.sequence.duration).toBe('420');
  });

  it('슬립한 컷은 슬립 결과의 인과 아웃을 프레임과 틱으로 쓴다', () => {
    const slipped = video[0].clipitem.find((item: Node) => item.name === 'boss rush.mp4' && item.start === '120');
    expect([slipped.start, slipped.end, slipped.in, slipped.out]).toEqual(['120', '240', '300', '420']);
    expect(slipped.pproTicksIn).toBe(String(Math.round((300 * 1001 / 60000) * TICKS)));
    expect(slipped.pproTicksOut).toBe(String(Math.round((420 * 1001 / 60000) * TICKS)));
    expect(slipped.pproTicksIn).toBe('1271350080000');
    expect(slipped.pproTicksOut).toBe('1779890112000');
    const plain = video[0].clipitem[0];
    expect([plain.start, plain.end, plain.in, plain.out, plain.pproTicksIn]).toEqual(['0', '120', '0', '120', '0']);
    expect(plain.file.duration).toBe(String(Math.round(30 * 60000 / 1001)));
  });

  it('속도가 다른 컷은 Time Remap과 소스 구간으로 쓴다', () => {
    const fast = video[0].clipitem.find((item: Node) => item.start === '240');
    expect([fast.start, fast.end, fast.in, fast.out]).toEqual(['240', '300', '0', '120']);
    expect(param(filterOf(fast, 'Time Remap'), 'speed')).toBe('200');
  });

  it('원본 크기에 맞춘 Basic Motion 비율을 쓴다', () => {
    const plain = video[0].clipitem[0];
    const motion = filterOf(plain, 'Basic Motion');
    expect(num(param(motion, 'scale'))).toBeCloseTo(56.25, 2);
    expect(param(motion, 'center')).toEqual({ horiz: '0', vert: '0' });
  });

  it('레이아웃 컷은 패널마다 클립으로 쌓고 Crop과 Basic Motion을 쓴다', () => {
    expect(video).toHaveLength(4);
    const first = video[0].clipitem.find((item: Node) => item.start === '300');
    const second = video[1].clipitem[0];
    expect([first.name, second.name]).toEqual(['boss rush.mp4', 'portrait 한글.mp4']);
    expect([second.start, second.end]).toEqual(['300', '360']);
    const crop = filterOf(first, 'Crop');
    expect(num(param(crop, 'left'))).toBeCloseTo(23.96, 1);
    expect(num(param(crop, 'top'))).toBeCloseTo(10.76, 1);
    expect(num(param(crop, 'bottom'))).toBeCloseTo(7.29, 1);
    expect(num(param(filterOf(first, 'Basic Motion'), 'scale'))).toBeCloseTo(108.02, 1);
    expect(video[1].clipitem).toHaveLength(1);
  });

  it('슬레이트는 슬롯 구간에 PNG 이름으로 놓이고 주 언어만 켠다', () => {
    const images = slateImages(doc);
    expect(images.map((image) => image.file)).toEqual(['slate-01-KO.png', 'slate-01-EN.png', 'slate-02-KO.png', 'slate-02-EN.png']);
    const [ko, en] = [video[2], video[3]];
    expect(ko.clipitem.map((item: Node) => [item.start, item.end, item.enabled, item.file.name])).toEqual([
      [String(gridFrame(doc, 0)), String(gridFrame(doc, 2)), 'TRUE', 'slate-01-KO.png'],
      [String(gridFrame(doc, 6)), String(gridFrame(doc, 8)), 'TRUE', 'slate-02-KO.png'],
    ]);
    expect(en.clipitem.map((item: Node) => [item.enabled, item.file.name])).toEqual([['FALSE', 'slate-01-EN.png'], ['FALSE', 'slate-02-EN.png']]);
    expect(ko.clipitem[0].name).toContain('오프닝');
    expect(en.clipitem[1].name).toContain('The End');
    expect(ko.clipitem[0].file.media.video.samplecharacteristics.width).toBe('1080');
    expect(xml).not.toContain('빈 구간');
  });

  it('오디오 클립은 이름별 트랙에 레벨, 페이드 전환과 함께 놓인다', () => {
    const a1 = audio.filter((track) => track.clipitem?.some((item: Node) => item.name === 'theme.wav' && item.start === '30'));
    expect(a1).toHaveLength(2);
    const [left, right] = a1;
    expect(left['@_premiereTrackType']).toBe('Stereo');
    expect([left['@_currentExplodedTrackIndex'], right['@_currentExplodedTrackIndex']]).toEqual(['0', '1']);
    const clip = left.clipitem[0];
    expect([clip.start, clip.end, clip.in, clip.out]).toEqual(['30', '330', '60', '360']);
    expect([clip.pproTicksIn, clip.pproTicksOut]).toEqual(['254016000000', '1525366080000']);
    expect(clip.sourcetrack).toEqual({ mediatype: 'audio', trackindex: '1' });
    expect(right.clipitem[0].sourcetrack.trackindex).toBe('2');
    expect(num(param(filterOf(clip, 'Audio Levels'), 'level'))).toBeCloseTo(10 ** (-6 / 20), 5);
    expect(left.transitionitem.map((item: Node) => [item.start, item.end, item.effect.name])).toEqual([['30', '60', 'Cross Fade (0dB)'], ['315', '330', 'Cross Fade (0dB)']]);
    const a2 = audio.find((track) => track.clipitem?.[0]?.start === '0' && track.clipitem[0].name === 'theme.wav')!;
    expect(a2.clipitem[0].enabled).toBe('FALSE');
  });

  it('소리가 딸린 컷은 영상과 연결된 오디오 클립을 둔다', () => {
    const picture = video[0].clipitem.find((item: Node) => item.start === '360');
    const sound = audio.filter((track) => track.clipitem?.some((item: Node) => item.start === '360' && item.name === 'boss rush.mp4'));
    expect(sound).toHaveLength(2);
    const voice = sound[0].clipitem[0];
    expect([voice.in, voice.out]).toEqual([picture.in, picture.out]);
    expect(num(param(filterOf(voice, 'Audio Levels'), 'level'))).toBeCloseTo(10 ** (-3 / 20), 5);
    const refs = (item: Node) => (item.link as Node[]).map((link) => link.linkclipref).sort();
    expect(refs(picture)).toEqual([picture['@_id'], voice['@_id'], sound[1].clipitem[0]['@_id']].sort());
    expect(refs(voice)).toEqual(refs(picture));
    expect(video[0].clipitem.filter((item: Node) => item.start !== '360' && item.link)).toHaveLength(0);
  });

  it('pathurl은 media 폴더의 상대 위치이고 원본마다 file은 한 번만 정의한다', () => {
    const urls = [...xml.matchAll(/<pathurl>([^<]*)<\/pathurl>/g)].map((match) => match[1]);
    expect(urls).toContain('media/boss%20rush.mp4');
    expect(urls).toContain('media/portrait%20%ED%95%9C%EA%B8%80.mp4');
    expect(urls).toContain('media/theme.wav');
    expect(urls).toContain('media/slate-01-KO.png');
    expect(urls.every((url) => url.startsWith('media/'))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('결과를 스냅샷 파일로 남긴다', () => {
    const file = resolve('tests/fixtures/premiere-export.xml');
    mkdirSync(resolve('tests/fixtures'), { recursive: true });
    writeFileSync(file, xml);
    expect(xml.startsWith('<?xml')).toBe(true);
  });
});

describe('Premiere xmeml 글자 트랙', () => {
  const cue = (id: string, seqIn: number, seqOut: number, text: string, extra: object = {}) => ({ id, rev: 0, seq_in: seqIn, seq_out: seqOut, text, slot: null, ...extra });
  const titled = () => editDoc.parse({
    ...compose(),
    texts: {
      EN: [
        cue('c1', 10, 100, 'Hello\nWorld'),
        cue('c2', 40, 80, 'Over', { layer: 2 }),
        cue('c3', 120, 200, 'Fading', { ass_overrides: [{ at: 0, tags: [{ name: 'fad', value: [300, 500] }] }] }),
      ],
      KO: [cue('k1', 10, 100, '안녕')],
    },
    outputs: [{ name: 'ko', rev: 0, lang: 'KO', w: 1080, h: 1920, preset: 'review', for: 'test' }, { name: 'en', rev: 0, lang: 'EN', w: 1080, h: 1920, preset: 'final', for: 'test' }],
  }) as EditDoc;
  const doc = titled();
  const xml = writeXmeml(doc, { name: '글자', sources });
  const tracks: Node[] = (parser.parse(xml).xmeml as Node).sequence.media.video.track;
  const index = (file: string) => tracks.findIndex((track) => track.clipitem?.some((item: Node) => item.file.name === file));
  const clipOf = (file: string) => tracks[index(file)].clipitem.find((item: Node) => item.file.name === file);

  it('글자 큐 하나가 클립 하나이고 시작과 끝은 큐의 프레임이며 켜는 언어는 final 출력의 언어다', () => {
    expect(titleImages(doc).map((image) => image.file)).toEqual(['title-01-EN.png', 'title-02-EN.png', 'title-03-EN.png', 'title-01-KO.png']);
    const c1 = clipOf('title-01-EN.png');
    expect([c1.start, c1.end, c1.enabled, c1.name]).toEqual(['10', '100', 'TRUE', 'Hello']);
    expect(clipOf('title-03-EN.png')).toMatchObject({ start: '120', end: '200' });
    expect(clipOf('title-01-KO.png').enabled).toBe('FALSE');
  });

  it('슬레이트도 같은 언어를 켜고 글자 트랙은 슬레이트 트랙 위에 쌓인다', () => {
    expect(tracks[index('slate-01-EN.png')].clipitem[0].enabled).toBe('TRUE');
    expect(tracks[index('slate-01-KO.png')].clipitem[0].enabled).toBe('FALSE');
    const slateTop = Math.max(index('slate-01-EN.png'), index('slate-01-KO.png'));
    expect(Math.min(index('title-01-EN.png'), index('title-02-EN.png'), index('title-01-KO.png'))).toBeGreaterThan(slateTop);
  });

  it('시간이 겹치는 큐는 다른 트랙에 두고 layer가 큰 큐가 위에 놓인다', () => {
    expect(index('title-02-EN.png')).toBeGreaterThan(index('title-01-EN.png'));
    expect(index('title-03-EN.png')).toBe(index('title-01-EN.png'));
  });

  it('fad는 Opacity 키프레임으로 옮긴다', () => {
    const effect = filterOf(clipOf('title-03-EN.png'), 'Opacity');
    const keys = (effect.parameter as Node[]).find((item) => item.parameterid === 'opacity')!.keyframe as Node[];
    expect(keys.map((key) => [key.when, key.value])).toEqual([['0', '0'], ['18', '100'], ['50', '100'], ['80', '0']]);
    expect(filterOf(clipOf('title-01-EN.png'), 'Opacity')).toBeUndefined();
  });

  it('글자 PNG를 media 폴더 아래로 가리키고 결과를 스냅샷 파일로 남긴다', () => {
    expect(xml).toContain('<pathurl>media/title-01-EN.png</pathurl>');
    mkdirSync(resolve('tests/fixtures'), { recursive: true });
    writeFileSync(resolve('tests/fixtures/premiere-export-titles.xml'), xml);
  });
});
