import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, claim, complete, finish, probeResult, proxyResult, runner, setup, shorts50Project, teardown, upload, type App } from './helpers.js';

const dirs: string[] = [];
afterEach(async () => { await teardown(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const t = (num: number, den = 1) => ({ num, den });
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skipPictures = !hasFfmpeg && process.env.TEMPEST_REQUIRE_FFMPEG !== '1';

type Content = { type: string; text?: string; data?: string; mimeType?: string };
type Sheet = { kind: string; cells: { time: number }[] };
async function renderSheet(app: App, jobId: string): Promise<{ isError?: boolean; content: Content[] }> {
  const response = await app.inject({
    method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'render_sheet', arguments: { job_id: jobId } } },
    headers: { ...agent, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  });
  expect(response.statusCode).toBe(200);
  return response.json().result;
}

async function queuedRender(app: App) {
  const p = await shorts50Project(app, 'Review');
  const video = await upload(app, p.id, 'v.mp4', Buffer.from('v'));
  await finish(app, video.id, 'probe', probeResult(video.id));
  await finish(app, video.id, 'proxy', proxyResult(video.id));
  expect((await batch(app, p.id, [
    { op: 'cut.add', args: { id: 'c1', media: video.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } },
    { op: 'cut.add', args: { id: 'c2', media: video.id, src_in_t: t(1), src_out_t: t(2), seq_in: 50 } },
    { op: 'output.upsert', args: { name: 'main', lang: 'KO' } },
  ])).statusCode).toBe(200);
  expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['main'] })).statusCode).toBe(200);
  return { projectId: p.id as string, job: await claim(app, ['render']) };
}

async function finishedRender(app: App) {
  const { projectId, job } = await queuedRender(app);
  const dir = mkdtempSync(join(tmpdir(), 'tempest-render-')); dirs.push(dir);
  const file = join(dir, 'render.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=320x180:rate=25:duration=1', '-f', 'lavfi', '-i', 'color=blue:size=320x180:rate=25:duration=1',
    '-filter_complex', 'concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', '-y', file]);
  const put = await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key: job.args.key }, runner);
  const url = new URL(put.json().url);
  expect((await call(app, 'PUT', url.pathname + url.search, readFileSync(file), { 'content-type': 'application/octet-stream' })).statusCode).toBeLessThan(300);
  const result = { key: job.args.key, duration: 2, frames: 50, w: 320, h: 180, fps_num: 25, fps_den: 1, lufs: -14, peak_dbtp: -1.5, size: 1, max_rss_mb: 1, elapsed_sec: 1, warnings: [] };
  expect((await complete(app, job, result)).statusCode).toBe(200);
  return { projectId, jobId: job.id as string, dir };
}

function jpegSize(jpeg: Buffer) {
  for (let at = 2; at < jpeg.length; at += 2 + jpeg.readUInt16BE(at + 2)) {
    if (jpeg[at + 1] >= 0xc0 && jpeg[at + 1] <= 0xc2) return { height: jpeg.readUInt16BE(at + 5), width: jpeg.readUInt16BE(at + 7) };
  }
  throw new Error('No JPEG frame header');
}
function pixel(dir: string, jpeg: Buffer, x: number, y: number) {
  const file = join(dir, 'sheet.jpg'); writeFileSync(file, jpeg);
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 * 1024 * 1024 });
  const at = (y * jpegSize(jpeg).width + x) * 3;
  return [rgb[at] > 128 ? 'R' : '-', rgb[at + 2] > 128 ? 'B' : '-'].join('');
}

describe.skipIf(skipPictures)('render_sheet pictures', () => {
  it('returns seam, beat and phone sheets drawn from the render result', async () => {
    const app = setup(); const { jobId, dir } = await finishedRender(app);
    const result = await renderSheet(app, jobId);
    expect(result.isError).toBeFalsy();
    expect(result.content.map((item) => item.mimeType ?? item.type)).toEqual(['text', 'image/jpeg', 'image/jpeg', 'image/jpeg']);
    const sheets = (JSON.parse(result.content[0].text!) as { sheets: Sheet[] }).sheets;
    expect(sheets.map((sheet) => sheet.kind)).toEqual(['seams', 'beats', 'phone']);
    const [seams, , phone] = result.content.slice(1).map((item) => Buffer.from(item.data!, 'base64'));
    expect(jpegSize(seams)).toEqual({ width: 5 * 384, height: 216 });
    expect(pixel(dir, seams, 2 * 384 + 192, 108)).toBe('-B');
    expect(pixel(dir, seams, 384 + 192, 108)).toBe('R-');
    expect(jpegSize(phone).width).toBe(sheets[2].cells.length * 360);
  }, 60_000);

  it('follows the document saved with the render job, not the current one', async () => {
    const app = setup(); const { projectId, jobId } = await finishedRender(app);
    expect((await batch(app, projectId, [
      { op: 'cut.trim', target_id: 'c1', expected_rev: 1, args: { src_out_t: t(3, 5) } },
      { op: 'cut.move', target_id: 'c2', expected_rev: 1, args: { seq_in: 30 } },
    ])).statusCode).toBe(200);
    const result = await renderSheet(app, jobId);
    const [seams] = (JSON.parse(result.content[0].text!) as { sheets: Sheet[] }).sheets;
    expect(seams.cells.map((cell) => cell.time)).toEqual([0.8, 0.9, 1, 1.1, 1.2]);
  }, 60_000);
});

it('render_sheet rejects a render without a result like render_result does', async () => {
  const app = setup(); const { job } = await queuedRender(app);
  const rest = await call(app, 'GET', `/api/renders/${job.id}`);
  expect(rest.statusCode).toBe(409);
  const result = await renderSheet(app, job.id);
  expect(result.isError).toBe(true);
  expect(JSON.parse(result.content[0].text!)).toEqual(rest.json());
});
