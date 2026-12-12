import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, claim, complete, finish, probeResult, project, proxyResult, runner, setup, shorts50Project, teardown, upload } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
async function tool(app: ReturnType<typeof setup>, name: string, args: object) {
  const response = await app.inject({
    method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    headers: { ...agent, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  });
  expect(response.statusCode).toBe(200);
  const result = response.json().result as { isError?: boolean; content: { text: string }[] };
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content[0].text);
}
const renderResult = (key: string) => ({ key, duration: 4, frames: 100, w: 1080, h: 1920, fps_num: 25, fps_den: 1, lufs: -14.1, peak_dbtp: -1.6, size: 123456, max_rss_mb: 812, elapsed_sec: 3.5, warnings: [] });

describe('render jobs', () => {
  it('creates one render job per output from the current document and keeps the result', async () => {
    const app = setup(); const p = await shorts50Project(app, 'Shorts');
    const video = await upload(app, p.id, 'voice.mp4', Buffer.from('video'));
    const audio = await upload(app, p.id, 'bgm.wav', Buffer.from('audio-bytes'));
    const edit = await batch(app, p.id, [
      { op: 'cut.add', args: { id: 'c1', media: video.id, src_in_t: t(0), src_out_t: t(4), seq_in: 0 } },
      { op: 'audio.add_clip', args: { id: 'a1', track: 'A1', media: audio.id, seq_in: 0, seq_out: 100 } },
      { op: 'output.upsert', args: { name: 'final', lang: 'KO', w: 1080, h: 1920, preset: 'final' } },
      { op: 'output.upsert', args: { name: 'review', lang: 'KO', w: 540, h: 960, preset: 'review' } },
    ]);
    expect(edit.statusCode).toBe(200); const version = edit.json().version;

    const blocked = await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['final'] });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().media.map((m: { id: string }) => m.id).sort()).toEqual([video.id, audio.id].sort());

    await finish(app, video.id, 'probe', probeResult(video.id, 10));
    await finish(app, audio.id, 'probe', { ...probeResult(audio.id, 30), width: null, height: null, fps_num: null, fps_den: null, vfr: null, frames: null, codec: null, pts_key: null });
    await finish(app, video.id, 'proxy', proxyResult(video.id));

    const started = await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['final', 'review'] });
    expect(started.statusCode).toBe(200);
    expect(started.json().jobs.map((j: { output: string; version: number }) => [j.output, j.version])).toEqual([['final', version], ['review', version]]);

    const job = await claim(app, ['render']);
    expect(job).toMatchObject({ kind: 'render', media_id: null, project_id: p.id });
    expect(job.args).toMatchObject({ output: { name: 'final', lang: 'KO', w: 1080, h: 1920, preset: 'final' }, version });
    expect(job.args.key).toMatch(new RegExp(`^render/${p.id}/[0-9a-f-]{36}/final__v${version}\\.mp4$`));
    expect(job.args.doc).toMatchObject({ schema: 'edit/3', cuts: [{ id: 'c1', media: video.id, track: 1 }] });
    expect(job.args.media[video.id]).toMatchObject({ name: 'voice.mp4', kind: 'video', probe: { duration: 10 } });
    expect(job.args.media[audio.id]).toMatchObject({ name: 'bgm.wav', kind: 'audio' });
    expect(Object.keys(job.inputs).sort()).toEqual([`src:${audio.id}`, `src:${video.id}`].sort());
    expect(job.inputs[`src:${video.id}`]).toMatch(/^http/);

    expect((await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key: `render/other/final__v${version}.mp4` }, runner)).statusCode).toBe(400);
    expect((await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key: `proxy/${video.id}.mp4` }, runner)).statusCode).toBe(400);
    const put = await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key: job.args.key }, runner);
    expect(put.statusCode).toBe(200); expect(put.json()).toMatchObject({ key: job.args.key });
    expect((await complete(app, job, { key: job.args.key })).statusCode).toBe(400);
    expect((await complete(app, job, renderResult(job.args.key))).statusCode).toBe(200);

    const list = await call(app, 'GET', `/api/projects/${p.id}/renders`);
    expect(list.statusCode).toBe(200);
    const final = list.json().renders.find((r: { output: string }) => r.output === 'final');
    expect(final).toMatchObject({ job_id: job.id, output: 'final', version, status: 'done', result: { duration: 4, frames: 100, lufs: -14.1 } });
    expect(list.json().renders.find((r: { output: string }) => r.output === 'review')).toMatchObject({ status: 'queued', result: null });

    const before = Date.now();
    const detail = await call(app, 'GET', `/api/renders/${job.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ job_id: job.id, output: 'final', version, result: renderResult(job.args.key) });
    expect(detail.json().url).toMatch(/^http/);
    const expires = Date.parse(detail.json().expires_at) - before;
    expect(expires).toBeGreaterThan(7 * 86400_000 - 60_000); expect(expires).toBeLessThan(7 * 86400_000 + 60_000);
  });
});

it('렌더 작업에 글자와 슬레이트 ASS를 싣는다', async () => {
  const app = setup(); const p = await shorts50Project(app, '합성');
  const edit = await batch(app, p.id, [
    { op: 'marker.set_beat_grid', args: { bpm: 150, offset_frame: 0, bars: 4 } },
    { op: 'slate.add', args: { id: 's', bg: '#334455', slot: { from_marker: 0, to_marker: 1 }, text: { KO: '가짜 슬레이트' } } },
    { op: 'text.add', args: { id: 't', lang: 'KO', seq_in: 0, seq_out: 50, text: '가짜 자막' } },
    { op: 'output.upsert', args: { name: 'main', lang: 'KO' } },
  ]);
  expect(edit.statusCode).toBe(200);
  expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['main'] })).statusCode).toBe(200);
  const job = await claim(app, ['render']);
  expect(job.args.ass).toContain('가짜 자막');
  expect(job.args.ass).toContain('가짜 슬레이트');
});

it('글꼴을 올리면 이름과 계측값을 남기고 그 프로젝트 렌더 입력에 싣는다', async () => {
  const app = setup(); const p = await shorts50Project(app, '글꼴'); const other = await shorts50Project(app, '다른');
  const font = await upload(app, p.id, 'Brand.ttf', Buffer.from('font-bytes'));
  expect(font).toMatchObject({ kind: 'font', status: 'transcoding' });
  expect((await call(app, 'GET', `/api/media/${font.id}/jobs`)).json().map((j: { kind: string }) => j.kind)).toEqual(['font_probe']);
  const info = { families: ['Brand'], full_name: 'Brand Bold', postscript_name: 'Brand-Bold', units_per_em: 1000, win_ascent: 900, win_descent: 300 };
  await finish(app, font.id, 'font_probe', info);
  const stored = (await call(app, 'GET', `/api/media/${font.id}`)).json();
  expect(stored.status).toBe('ready'); expect(JSON.parse(stored.probe)).toEqual(info);
  const elsewhere = await upload(app, other.id, 'Other.otf', Buffer.from('other-font'));
  await finish(app, elsewhere.id, 'font_probe', info);
  const pending = await upload(app, p.id, 'Pending.otf', Buffer.from('pending-font'));
  expect(pending.kind).toBe('font');
  expect((await batch(app, p.id, [
    { op: 'text.add', args: { id: 't', lang: 'KO', seq_in: 0, seq_out: 50, text: '글자' } },
    { op: 'output.upsert', args: { name: 'main', lang: 'KO' } },
  ])).statusCode).toBe(200);
  expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['main'] })).statusCode).toBe(200);
  const job = await claim(app, ['render']);
  expect(job.args.fonts).toEqual([{ id: font.id, name: 'Brand.ttf' }]);
  expect(Object.keys(job.inputs)).toEqual([`font:${font.id}`]);
  expect(job.inputs[`font:${font.id}`]).toMatch(/^http/);
});

it('다른 프로젝트에 올린 글꼴을 라이브러리에 담으면 그 프로젝트 렌더 입력에 싣는다', async () => {
  const app = setup(); const owner = await shorts50Project(app, '올린 곳'); const p = await shorts50Project(app, '담은 곳');
  const font = await upload(app, owner.id, 'Brand.ttf', Buffer.from('font-bytes'));
  const info = { families: ['Brand'], full_name: 'Brand Bold', postscript_name: 'Brand-Bold', units_per_em: 1000, win_ascent: 900, win_descent: 300 };
  await finish(app, font.id, 'font_probe', info);
  expect(await tool(app, 'library_add', { project_id: p.id, media_ids: [font.id] })).toEqual({ added: 1 });
  expect((await batch(app, p.id, [
    { op: 'text.add', args: { id: 't', lang: 'KO', seq_in: 0, seq_out: 50, text: '글자' } },
    { op: 'output.upsert', args: { name: 'main', lang: 'KO' } },
  ])).statusCode).toBe(200);
  expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['main'] })).statusCode).toBe(200);
  const job = await claim(app, ['render']);
  expect(job.args.fonts).toEqual([{ id: font.id, name: 'Brand.ttf' }]);
  expect(job.inputs).toHaveProperty(`font:${font.id}`);
});

async function twoShapes(app: ReturnType<typeof setup>) {
  const p = await shorts50Project(app, '설정');
  expect((await batch(app, p.id, [
    { op: 'text.add', args: { id: 't', lang: 'KO', seq_in: 0, seq_out: 50, text: '글자' } },
    { op: 'output.upsert', args: { name: 'wide', lang: 'KO', w: 1920, h: 1080, preset: 'final' } },
    { op: 'output.upsert', args: { name: 'tall', lang: 'KO', w: 1080, h: 1920, preset: 'final' } },
  ])).statusCode).toBe(200);
  return p;
}
const listed = async (app: ReturnType<typeof setup>, projectId: string) => Object.fromEntries(((await call(app, 'GET', `/api/projects/${projectId}/renders`)).json().renders as { output: string; settings: unknown }[]).map((r) => [r.output, r.settings]));

it('고른 해상도, fps, 최대 비트레이트를 출력 화면비대로 작업 args와 목록에 싣는다', async () => {
  const app = setup(); const p = await twoShapes(app);
  const settings = { short_side: 720, fps: t(30000, 1001), max_bitrate_kbps: 6000 };
  expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['wide', 'tall'], settings })).statusCode).toBe(200);
  const wide = await claim(app, ['render']);
  expect((await complete(app, wide, renderResult(wide.args.key))).statusCode).toBe(200);
  const jobs = [wide, await claim(app, ['render'])];
  expect(jobs[0].args.output).toMatchObject({ name: 'wide', w: 1280, h: 720, preset: 'final', fps: t(30000, 1001), max_bitrate_kbps: 6000 });
  expect(jobs[1].args.output).toMatchObject({ name: 'tall', w: 720, h: 1280, preset: 'final', fps: t(30000, 1001), max_bitrate_kbps: 6000 });
  expect(await listed(app, p.id)).toEqual({ wide: { w: 1280, h: 720, fps: t(30000, 1001), max_bitrate_kbps: 6000 }, tall: { w: 720, h: 1280, fps: t(30000, 1001), max_bitrate_kbps: 6000 } });
});

it('설정 없이 걸면 출력 크기, 문서의 out_fps, preset 상한 그대로다', async () => {
  const app = setup(); const p = await twoShapes(app);
  expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['wide'] })).statusCode).toBe(200);
  const job = await claim(app, ['render']);
  expect(job.args.output).toEqual({ name: 'wide', lang: 'KO', w: 1920, h: 1080, preset: 'final', fps: t(25), max_bitrate_kbps: 18000 });
  expect(await listed(app, p.id)).toEqual({ wide: { w: 1920, h: 1080, fps: t(25), max_bitrate_kbps: 18000 } });
});

it('홀수 짧은 변과 범위 밖 최대 비트레이트는 400이다', async () => {
  const app = setup(); const p = await twoShapes(app);
  for (const settings of [{ short_side: 721 }, { max_bitrate_kbps: 999 }, { max_bitrate_kbps: 100001 }]) {
    expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['wide'], settings })).statusCode).toBe(400);
  }
  expect((await call(app, 'GET', `/api/projects/${p.id}/renders`)).json().renders).toEqual([]);
});
