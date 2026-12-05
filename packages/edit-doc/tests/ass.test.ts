import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { editDoc } from '@tempest/contracts';
import { importAss, writeAss } from '../src/index.js';

it('합성 ASS를 왕복해 모든 프레임을 보존하고 손글씨 사건을 합친다', () => {
  const ass = readFileSync(resolve('tests/fixtures/synthetic.ass'), 'utf8');
  const doc = editDoc.parse({ schema: 'edit/3', sequence: { w: 1080, h: 1920, fps: { num: 25, den: 1 }, length: 100 }, markers: { beat_grid: null, list: [] }, cuts: [], slates: [], text_slots: {}, texts: {}, audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1 } }, outputs: [] });
  const imported = importAss(ass, doc.sequence.fps);
  expect(imported.cues.filter((cue) => cue.text.includes('가짜 손글씨'))).toHaveLength(1);
  expect(imported.cues.find((cue) => cue.text.includes('가짜 손글씨'))?.steps).toHaveLength(4);
  doc.text_slots = imported.slots; doc.texts.KO = imported.cues; doc.wrap_style = imported.wrapStyle;
  const dir = mkdtempSync(join(tmpdir(), 'tempest-ass-'));
  try {
    writeFileSync(join(dir, 'source.ass'), ass); writeFileSync(join(dir, 'result.ass'), writeAss(doc, 'KO'));
    const fonts = resolve('../../worker/tempest_worker/fonts');
    const graph = `[0:v]split[a][b];[a]ass=${join(dir, 'source.ass')}:fontsdir=${fonts}[x];[b]ass=${join(dir, 'result.ass')}:fontsdir=${fonts}[y];[x][y]psnr=stats_file=${join(dir, 'psnr.log')}`;
    const result = spawnSync('ffmpeg', ['-hide_banner', '-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=25:d=4', '-filter_complex', graph, '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] });
    expect(result.status).toBe(0);
    const frames = readFileSync(join(dir, 'psnr.log'), 'utf8').trim().split('\n');
    expect(frames).toHaveLength(100);
    for (const frame of frames) {
      const psnr = frame.match(/psnr_avg:([\d.]+|inf)/);
      expect(psnr).not.toBeNull();
      expect(psnr![1] === 'inf' || Number(psnr![1]) >= 50).toBe(true);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 120000);
