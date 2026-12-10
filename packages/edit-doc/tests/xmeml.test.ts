import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { editDoc, type EditDoc } from '@tempest/contracts';
import { decodeSourceText, encodeSourceText, gridFrame, layoutPreset, seconds, slateImages, titleImages, usedRanges, writeXmeml, type XmemlPiece, type XmemlSource } from '../src/index.js';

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
  isArray: (name) => ['track', 'clipitem', 'transitionitem', 'filter', 'link', 'parameter', 'keyframe', 'marker'].includes(name),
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
const markersOf = (xml: string): Node[] => (parser.parse(xml).xmeml as Node).sequence.marker ?? [];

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

  it('시퀀스 끝 앞의 박자마다 마디.박 이름의 마커를 gridFrame 자리에 둔다', () => {
    const markers = markersOf(xml);
    const beats = Array.from({ length: 14 }, (_, beat) => gridFrame(doc, beat));
    expect(gridFrame(doc, beats.length)).toBeGreaterThanOrEqual(Number(root.sequence.duration));
    expect(markers).toHaveLength(beats.length);
    expect(markers.map((marker) => marker.in)).toEqual(beats.map(String));
    expect([markers[0].name, markers[4].name]).toEqual(['1.1', '2.1']);
    expect(markers.every((marker) => marker.out === '-1' && marker.comment === '')).toBe(true);
  });

  it('offset_frame 자리의 박자가 1.1이고 웹 박자선처럼 그 앞에는 마커가 없다', () => {
    const shifted = compose();
    shifted.markers.beat_grid!.offset_frame = 100;
    const markers = markersOf(writeXmeml(shifted, { name: '오프셋', sources }));
    expect([markers[0].name, markers[0].in]).toEqual(['1.1', '100']);
    expect(markers.every((marker) => Number(marker.in) >= 100)).toBe(true);
  });

  it('결과를 스냅샷 파일로 남긴다', () => {
    const file = resolve('tests/fixtures/premiere-export.xml');
    mkdirSync(resolve('tests/fixtures'), { recursive: true });
    writeFileSync(file, xml);
    expect(xml.startsWith('<?xml')).toBe(true);
  });
});

describe('Premiere xmeml 글자 트랙', () => {
  const cue = (id: string, seqIn: number, seqOut: number, text: string, extra: object = {}) => ({ id, rev: 0, seq_in: seqIn, seq_out: seqOut, text, slot: null, pos: [540, 960], size: 100, color: '#FF0000', ...extra });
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
  const items = (kind: 'graphic' | 'picture') => tracks.flatMap((track, index) => (track.clipitem ?? []).map((item: Node) => ({ item, index })))
    .filter(({ item }) => (kind === 'graphic' ? item.file.mediaSource === 'GraphicAndType' : /^(title|slate)-/.test(item.file.name ?? '')));
  const graphic = (name: string) => items('graphic').find(({ item }) => item.name === name)!;
  const picture = (file: string) => items('picture').find(({ item }) => item.file.name === file)!;
  const sourceText = (item: Node) => decodeSourceText((item.filter as Node[]).map((f) => f.effect).find((e: Node) => e.effectid === 'GraphicAndType').parameter.find((p: Node) => p.parameterid === '1').value);

  it('글자 큐 하나가 Premiere 그래픽 글자 클립 하나이고 Source Text를 풀면 큐의 글, 글꼴, 크기, 색이다', () => {
    const { item } = graphic('Hello');
    expect([item.start, item.end, item.enabled]).toEqual(['10', '100', 'TRUE']);
    expect(item.file.mediaSource).toBe('GraphicAndType');
    const effect = (item.filter as Node[]).map((f) => f.effect).find((e: Node) => e.effectid === 'GraphicAndType');
    expect([effect.effectcategory, effect.effecttype]).toEqual(['graphic', 'filter']);
    const text = sourceText(item).mTextParam;
    const sheet = text.mStyleSheet;
    expect(sheet.mText).toBe('Hello\rWorld');
    expect(new Set(sheet.mFontName.mParamValues.map((entry: unknown[]) => entry[1]))).toEqual(new Set(['Pretendard-Black']));
    expect(sheet.mFontSize.mParamValues).toEqual([[0, Math.round(100 * 2048 / 2444 * 100) / 100]]);
    expect(sheet.mFillColor.mParamValues[0][1]).toBe(0xff0000);
    expect(text.mAlignment).toBe(2);
    const position = (effect.parameter as Node[]).find((p) => p.parameterid === '3')!.value.split(',')[1].split(':').map(Number);
    expect(position[0]).toBeCloseTo(0.5, 4);
    expect(position[1]).toBeCloseTo(0.4633, 3);
  });

  it('예제 Source Text를 풀고 mText만 바꿔 다시 싸면 나머지는 그대로다', () => {
    const blob = readFileSync(resolve('tests/fixtures/premiere_generators.xml'), 'utf8').match(/<value>(k[A-Za-z0-9+/=\s]+)<\/value>/)![1].replace(/\s+/g, "");
    const original = decodeSourceText(blob as string);
    expect(encodeSourceText(original)).toBe(blob);
    const length = Buffer.from(blob as string, 'base64').readUInt32LE(0);
    expect(length).toBe(Buffer.from(blob as string, 'base64').length - 8);
    const changed = structuredClone(original); changed.mTextParam.mStyleSheet.mText = 'Changed\rText';
    const again = decodeSourceText(encodeSourceText(changed));
    expect(again.mTextParam.mStyleSheet.mText).toBe('Changed\rText');
    again.mTextParam.mStyleSheet.mText = original.mTextParam.mStyleSheet.mText;
    expect(again).toEqual(original);
  });

  it('켜는 언어는 final 출력의 언어이고 글자 클립, 슬레이트만 켜지며 참고 그림 클립은 모두 꺼져 있다', () => {
    expect(titleImages(doc).map((image) => image.file)).toEqual(['title-01-EN.png', 'title-02-EN.png', 'title-03-EN.png', 'title-01-KO.png']);
    expect(items('graphic').map(({ item }) => [item.name, item.enabled])).toEqual(expect.arrayContaining([['Hello', 'TRUE'], ['Over', 'TRUE'], ['Fading', 'TRUE'], ['안녕', 'FALSE']]));
    expect(items('picture').filter(({ item }) => item.file.name.startsWith('title-')).map(({ item }) => item.enabled)).toEqual(['FALSE', 'FALSE', 'FALSE', 'FALSE']);
    expect(items('picture').filter(({ item }) => item.file.name.startsWith('title-')).every(({ item }) => item.name.includes('참고'))).toBe(true);
    expect(items('picture').find(({ item }) => item.file.name === 'slate-01-EN.png')!.item.enabled).toBe('TRUE');
    expect(items('picture').find(({ item }) => item.file.name === 'slate-01-KO.png')!.item.enabled).toBe('FALSE');
  });

  it('트랙은 슬레이트, 참고 그림, 글자 순으로 위로 쌓인다', () => {
    const slateTop = Math.max(picture('slate-01-EN.png').index, picture('slate-01-KO.png').index);
    const referenceTop = Math.max(...items('picture').filter(({ item }) => item.file.name.startsWith('title-')).map(({ index }) => index));
    expect(Math.min(...items('picture').filter(({ item }) => item.file.name.startsWith('title-')).map(({ index }) => index))).toBeGreaterThan(slateTop);
    expect(Math.min(...items('graphic').map(({ index }) => index))).toBeGreaterThan(referenceTop);
  });

  it('시간이 겹치는 큐는 다른 트랙에 두고 layer가 큰 큐가 위에 놓인다', () => {
    expect(graphic('Over').index).toBeGreaterThan(graphic('Hello').index);
    expect(graphic('Fading').index).toBe(graphic('Hello').index);
  });

  it('fad는 Opacity 키프레임으로 옮긴다', () => {
    const effect = (graphic('Fading').item.filter as Node[]).map((f) => f.effect).find((e: Node) => e.name === 'Opacity');
    const keys = (effect.parameter as Node[]).find((item) => item.parameterid === 'opacity')!.keyframe as Node[];
    expect(keys.map((key) => [key.when, key.value])).toEqual([['0', '0'], ['18', '100'], ['50', '100'], ['80', '0']]);
    expect((graphic('Hello').item.filter as Node[]).map((f) => f.effect.name)).not.toContain('Opacity');
  });

  it('참고 PNG는 media 폴더 아래를 가리키고 결과를 스냅샷 파일로 남긴다', () => {
    expect(xml).toContain('<pathurl>media/title-01-EN.png</pathurl>');
    mkdirSync(resolve('tests/fixtures'), { recursive: true });
    writeFileSync(resolve('tests/fixtures/premiere-export-titles.xml'), xml);
  });
});

describe('Premiere xmeml 잘린 파일', () => {
  const doc = compose();
  doc.audio.clips.push({ id: 'a3', rev: 0, track: 'A1', media: 'm4', seq_in: 400, seq_out: 460, src_in_t: frame(900), level_db: null, fade_in: 0, fade_out: 0, atempo: 1, muted: false });
  const pieces: Record<string, XmemlPiece[]> = {
    m1: [
      { file: 'boss rush_part1.mp4', start: frame(0), end: frame(200), frames: 210 },
      { file: 'boss rush_part2.mp4', start: frame(240), end: frame(500), frames: 275 },
    ],
    m4: [{ file: 'portrait 한글_part1.mp4', start: frame(0), end: frame(100), frames: 111 }, { file: 'portrait 한글_part2.mp4', start: frame(850), end: frame(1000), frames: 160 }],
  };
  const root = parser.parse(writeXmeml(doc, { name: '잘림', sources, pieces })).xmeml as Node;
  const video: Node[] = root.sequence.media.video.track;
  const audio: Node[] = root.sequence.media.audio.track;
  const frames = (value: number) => String(Math.round((value * 1001) / 60000 * TICKS));

  it('컷, 레이아웃 패널, 소리, 오디오 트랙 클립의 쓴 구간이 원본별로 모인다', () => {
    const ranges = usedRanges(doc, sources);
    expect(Object.keys(ranges).sort()).toEqual(['m1', 'm4']);
    const spans = (id: string) => ranges[id].map((range) => [seconds(range.in), seconds(range.out)]);
    expect(spans('m1')).toContainEqual([seconds(frame(300)), seconds(frame(420))]);
    expect(spans('m1')).toContainEqual([seconds(frame(0)), seconds(frame(120))]);
    expect(spans('m1')).toContainEqual([seconds(frame(0)), seconds(frame(60))]);
    expect(spans('m4')).toContainEqual([seconds(frame(0)), seconds(frame(60))]);
    expect(spans('m4')).toContainEqual([seconds(frame(900)), seconds(frame(960))]);
  });

  it('각 클립은 자기 구간을 품은 파일을 가리키고 인, 아웃, 틱은 원본 값에서 오프셋을 뺀 값이다', () => {
    const slipped = video[0].clipitem.find((item: Node) => item.start === '120');
    expect(slipped.file.pathurl).toBe('media/boss%20rush_part2.mp4');
    expect([slipped.in, slipped.out]).toEqual(['60', '180']);
    expect(slipped.pproTicksIn).toBe(frames(60));
    expect(slipped.pproTicksOut).toBe(frames(180));
    expect(slipped.file.duration).toBe('275');
    expect(slipped.name).toBe('boss rush.mp4');
    const plain = video[0].clipitem[0];
    expect([plain.file.pathurl, plain.in, plain.out, plain.pproTicksIn, plain.file.duration]).toEqual(['media/boss%20rush_part1.mp4', '0', '120', '0', '210']);
  });

  it('같은 원본을 멀리 떨어져 두 번 쓰면 파일이 둘이고 레이아웃 패널과 오디오 트랙 클립도 구간의 파일을 가리킨다', () => {
    const second = video[1].clipitem[0];
    expect(second.file.pathurl).toBe('media/portrait%20%ED%95%9C%EA%B8%80_part1.mp4');
    expect([second.in, second.out]).toEqual(['0', '60']);
    const track = audio.flatMap((lane) => lane.clipitem as Node[]).find((item: Node) => item.start === '400');
    expect(track.file.pathurl).toBe('media/portrait%20%ED%95%9C%EA%B8%80_part2.mp4');
    expect([track.in, track.out, track.pproTicksIn]).toEqual(['50', '110', frames(50)]);
    const urls = [...writeXmeml(doc, { name: '잘림', sources, pieces }).matchAll(/<pathurl>([^<]*)<\/pathurl>/g)].map((match) => match[1]);
    expect(urls.filter((url) => url.includes('_part')).sort()).toEqual(['media/boss%20rush_part1.mp4', 'media/boss%20rush_part2.mp4', 'media/portrait%20%ED%95%9C%EA%B8%80_part1.mp4', 'media/portrait%20%ED%95%9C%EA%B8%80_part2.mp4']);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('쓴 부분만 XML의 마커는 전체 XML의 마커와 같다', () => {
    const whole = markersOf(writeXmeml(doc, { name: '잘림', sources }));
    expect(whole.length).toBeGreaterThan(0);
    expect(markersOf(writeXmeml(doc, { name: '잘림', sources, pieces }))).toEqual(whole);
  });

  it('조각이 없으면 지금과 같은 XML이다', () => {
    expect(writeXmeml(doc, { name: '잘림', sources, pieces: {} })).toBe(writeXmeml(doc, { name: '잘림', sources }));
  });
});

describe('Premiere xmeml 모노 원본', () => {
  const withVoice: Record<string, XmemlSource> = {
    ...sources,
    v1: { name: 'voice.wav', kind: 'audio', duration: 60, width: null, height: null, fps_num: null, fps_den: null, has_audio: true, sample_rate: 48000, audio_channels: 1 },
    v2: { name: 'mono cut.mp4', kind: 'video', duration: 30, width: 1920, height: 1080, fps_num: 60000, fps_den: 1001, has_audio: true, sample_rate: 48000, audio_channels: 1 },
    m3: { ...sources.m3, audio_channels: 2 },
  };
  const voice = { id: 'a1', rev: 0, track: 'A1', media: 'v1', seq_in: 30, seq_out: 330, src_in_t: t(1), level_db: null, fade_in: 30, fade_out: 15, atempo: 1, muted: false };
  const write = (change: (doc: EditDoc) => void) => {
    const doc = compose(); change(doc);
    const media = (parser.parse(writeXmeml(doc, { name: '모노', sources: withVoice })).xmeml as Node).sequence.media;
    return { video: media.video.track as Node[], audio: media.audio.track as Node[] };
  };
  const named = (tracks: Node[], name: string) => tracks.flatMap((track) => ((track.clipitem ?? []) as Node[]).filter((item) => item.name === name).map((item) => ({ item, track })));

  it('모노 오디오 클립은 0번 줄에 mono clipitem 하나만 있고 짝 줄에는 그 클립과 전환이 없다', () => {
    const { audio } = write((doc) => { doc.audio.clips = [voice]; });
    const found = named(audio, 'voice.wav');
    expect(found).toHaveLength(1);
    const [{ item, track }] = found;
    expect(item.file.media.audio.channelcount).toBe('1');
    expect(item['@_premiereChannelType']).toBe('mono');
    expect(item.sourcetrack).toEqual({ mediatype: 'audio', trackindex: '1' });
    expect(track['@_currentExplodedTrackIndex']).toBe('0');
    expect(track.transitionitem).toHaveLength(2);
    const pair = audio[audio.indexOf(track) + 1];
    expect(pair['@_currentExplodedTrackIndex']).toBe('1');
    expect(pair.clipitem ?? []).toHaveLength(0);
    expect(pair.transitionitem ?? []).toHaveLength(0);
  });

  it('소리가 모노인 영상 컷은 오디오 clipitem 하나를 두고 링크는 영상과 그 클립만 잇는다', () => {
    const { video, audio } = write((doc) => { doc.cuts = [{ ...doc.cuts.find((cut) => cut.id === 'sound')!, media: 'v2' }]; doc.audio.clips = []; });
    const [{ item: picture }] = named(video, 'mono cut.mp4');
    const sound = named(audio, 'mono cut.mp4');
    expect(sound).toHaveLength(1);
    expect(sound[0].item['@_premiereChannelType']).toBe('mono');
    const refs = (item: Node) => (item.link as Node[]).map((link) => link.linkclipref).sort();
    expect(refs(picture)).toEqual([picture['@_id'], sound[0].item['@_id']].sort());
    expect(refs(sound[0].item)).toEqual(refs(picture));
  });

  it('같은 트랙 쌍에 모노가 섞여도 스테레오 원본은 channelcount 2의 두 클립 그대로다', () => {
    const { audio } = write((doc) => { doc.audio.clips = [voice, { ...voice, id: 'a2', media: 'm3', seq_in: 360, seq_out: 420, fade_in: 0, fade_out: 0 }]; });
    const stereo = named(audio, 'theme.wav');
    expect(stereo.map(({ item }) => [item['@_premiereChannelType'], item.sourcetrack.trackindex])).toEqual([['stereo', '1'], ['stereo', '2']]);
    expect(stereo.map(({ track }) => track['@_currentExplodedTrackIndex'])).toEqual(['0', '1']);
    expect(stereo[0].item.file.media.audio.channelcount).toBe('2');
    expect(named(audio, 'voice.wav')).toHaveLength(1);
    expect(stereo[0].track).toBe(named(audio, 'voice.wav')[0].track);
  });
});
