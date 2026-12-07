import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { editDoc, type EditDoc } from '@tempest/contracts';
import { importAss, writeAss } from '../src/index.js';

it('합성 ASS의 손글씨 사건을 하나의 계단 cue로 합친다', () => {
  const ass = readFileSync(resolve('tests/fixtures/synthetic.ass'), 'utf8');
  const imported = importAss(ass, { num: 25, den: 1 });
  expect(imported.cues.filter((cue) => cue.text.includes('가짜 손글씨'))).toHaveLength(1);
  expect(imported.cues.find((cue) => cue.text.includes('가짜 손글씨'))?.steps).toHaveLength(4);
});

it('kerning이 켜진 문서만 [Script Info]에 Kerning: yes를 쓴다', () => {
  const doc = editDoc.parse({
    schema: 'edit/3', sequence: { w: 2560, h: 1440, fps: { num: 25, den: 1 }, out_fps: { num: 25, den: 1 }, length: 0 }, markers: { beat_grid: null, list: [] },
    cuts: [], slates: [], text_slots: {}, texts: { EN: [] }, audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [],
  }) as EditDoc;
  const scriptInfo = (value: EditDoc) => writeAss(value, 'EN').split('[V4+ Styles]')[0];
  expect(scriptInfo({ ...doc, kerning: true })).toContain('Kerning: yes');
  expect(scriptInfo(doc)).not.toContain('Kerning');
  expect(writeAss({ ...doc, kerning: false }, 'EN')).toBe(writeAss(doc, 'EN'));
});

it.each([
  { size: [1920, 1080], caption: { fontSize: '49', pos: '960,972', margin: '115' }, title: { fontSize: '54', pos: '960,108', margin: '60' } },
  { size: [1080, 1920], caption: { fontSize: '67', pos: '540,1498', margin: '60' }, title: { fontSize: '96', pos: '540,192', margin: '60' } },
])('자리가 없는 자막은 $size 화면의 하단·상단 기본 자리로 쓴다', ({ size: [w, h], caption, title }) => {
  const cue = (id: string, seqIn: number, slot: string | null) => ({ id, rev: 0, seq_in: seqIn, seq_out: seqIn + 25, text: id, slot, pos: null, size: null, color: null });
  const doc = editDoc.parse({
    schema: 'edit/3', sequence: { w, h, fps: { num: 25, den: 1 }, out_fps: { num: 25, den: 1 }, length: 0 }, markers: { beat_grid: null, list: [] },
    cuts: [], slates: [], text_slots: {}, texts: { KO: [cue('none', 0, null), cue('named', 25, 'caption'), cue('head', 50, 'title'), cue('other', 75, 'sub')] },
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [],
  }) as EditDoc;
  const lines = writeAss(doc, 'KO').split('\n');
  const styleOf = (name: string) => {
    const fields = lines.find((line) => line.startsWith(`Style: ${name},`))?.split(',');
    return fields && { fontSize: fields[2], alignment: fields[18], marginL: fields[19], marginR: fields[20] };
  };
  const dialogueOf = (text: string) => lines.find((line) => line.startsWith('Dialogue:') && line.endsWith(`}${text}`) || line.startsWith('Dialogue:') && line.endsWith(`,${text}`)) ?? '';
  expect(styleOf('caption')).toEqual({ fontSize: caption.fontSize, alignment: '2', marginL: caption.margin, marginR: caption.margin });
  expect(styleOf('title')).toEqual({ fontSize: title.fontSize, alignment: '8', marginL: title.margin, marginR: title.margin });
  for (const text of ['none', 'named']) {
    expect(dialogueOf(text)).toContain(`,caption,,0,0,0,,{\\pos(${caption.pos})\\q0}`);
  }
  expect(dialogueOf('head')).toContain(`,title,,0,0,0,,{\\pos(${title.pos})\\q0}`);
  expect(dialogueOf('other')).toContain(',Default,,0,0,0,,other');
});

it('자리 없는 자막도 문서에 정한 하단 자막 모양이 있으면 그 모양을 쓴다', () => {
  const doc = editDoc.parse({
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: { num: 25, den: 1 }, out_fps: { num: 25, den: 1 }, length: 0 }, markers: { beat_grid: null, list: [] },
    cuts: [], slates: [], text_slots: { caption: { size: 33, anchor: 'bottom', pos: [100, 200] } },
    texts: { KO: [{ id: 'none', rev: 0, seq_in: 0, seq_out: 25, text: 'none', slot: null, pos: null, size: null, color: null }] },
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [],
  }) as EditDoc;
  const ass = writeAss(doc, 'KO');
  expect(ass.match(/^Style: caption,[^,]+,33,/gm)).toHaveLength(1);
  expect(ass).toContain(',caption,,0,0,0,,{\\pos(100,200)}none');
});
