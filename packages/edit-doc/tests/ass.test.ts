import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { importAss } from '../src/index.js';

it('합성 ASS의 손글씨 사건을 하나의 계단 cue로 합친다', () => {
  const ass = readFileSync(resolve('tests/fixtures/synthetic.ass'), 'utf8');
  const imported = importAss(ass, { num: 25, den: 1 });
  expect(imported.cues.filter((cue) => cue.text.includes('가짜 손글씨'))).toHaveLength(1);
  expect(imported.cues.find((cue) => cue.text.includes('가짜 손글씨'))?.steps).toHaveLength(4);
});
