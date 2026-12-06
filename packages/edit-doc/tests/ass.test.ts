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
