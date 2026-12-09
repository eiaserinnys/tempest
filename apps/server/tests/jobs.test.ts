import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, claim, clock, complete, director, fail, finish, mediaOf, probeResult, project, proxyResult, runner, setup, shorts50Project, teardown, upload } from './helpers.js';

afterEach(teardown);
const all = ['probe', 'thumbs', 'music_analyze', 'proxy', 'scene_detect', 'scene_clip'];
const jobsOf = async (app: ReturnType<typeof setup>, mediaId: string) => (await call(app, 'GET', `/api/media/${mediaId}/jobs`)).json() as { id: string; kind: string; status: string; priority: number; error: string | null }[];

const everything = [...all, 'render'];
async function queueRenders(app: ReturnType<typeof setup>, outputs: string[]) {
  const p = await shorts50Project(app, 'R');
  expect((await batch(app, p.id, [
    { op: 'text.add', args: { id: 't', lang: 'KO', seq_in: 0, seq_out: 50, text: '글자' } },
    ...outputs.map((name) => ({ op: 'output.upsert', args: { name, lang: 'KO' } })),
  ])).statusCode).toBe(200);
  expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs })).statusCode).toBe(200);
  return p;
}

describe('job queue', () => {
  it('hands out a render before waiting upload processing jobs when the previous job was not a render', async () => {
    const app = setup(); const p = await project(app, 'A');
    const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    await finish(app, video.id, 'probe', probeResult(video.id));
    await upload(app, p.id, 'w.mp4', Buffer.alloc(10, 2));
    await queueRenders(app, ['main']);
    expect((await claim(app, everything)).kind).toBe('render');
  });

  it('alternates between renders and upload processing jobs while both wait', async () => {
    const app = setup(); const p = await project(app, 'A');
    await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    await upload(app, p.id, 'w.mp4', Buffer.alloc(10, 2));
    await queueRenders(app, ['first', 'second']);
    const kinds: string[] = [];
    for (let turn = 0; turn < 4; turn++) {
      const job = await claim(app, everything); kinds.push(job.kind);
      expect((await fail(app, job)).statusCode).toBe(200);
      clock.now += 1000;
    }
    expect(kinds).toEqual(['render', 'probe', 'render', 'probe']);
  });

  it('keeps handing out renders after a render when only renders wait', async () => {
    const app = setup(); await queueRenders(app, ['first', 'second']);
    for (let turn = 0; turn < 2; turn++) {
      const job = await claim(app, everything); expect(job.kind).toBe('render');
      expect((await fail(app, job)).statusCode).toBe(200);
      clock.now += 1000;
    }
    expect(await claim(app, everything)).toBeNull();
  });

  it('holds a second render while one is running but still hands out other jobs', async () => {
    const app = setup(); const p = await queueRenders(app, ['first', 'second']);
    expect((await claim(app, everything, 'old')).kind).toBe('render');
    await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    expect((await claim(app, everything, 'new')).kind).toBe('probe');
    expect(await claim(app, everything, 'new')).toBeNull();
  });

  it('claims only jobs whose dependency is done and orders by priority among them', async () => {
    const app = setup(); const p = await project(app, 'A');
    const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(3000, 1));
    const audio = await upload(app, p.id, 'm.wav', Buffer.alloc(1000, 2));
    const first = await claim(app, all); const second = await claim(app, all);
    expect([first.kind, first.media_id, second.kind, second.media_id]).toEqual(['probe', audio.id, 'probe', video.id]);
    expect(await claim(app, all)).toBeNull();
    expect((await complete(app, second, probeResult(video.id))).statusCode).toBe(200);
    const thumbs = await claim(app, all); expect(thumbs.kind).toBe('thumbs');
    const proxy = await claim(app, all); expect(proxy.kind).toBe('proxy');
    expect(await claim(app, ['scene_detect'])).toBeNull();
    expect((await complete(app, proxy, proxyResult(video.id))).statusCode).toBe(200);
    expect((await claim(app, all)).kind).toBe('scene_detect');
  });

  it('requeues a job after five minutes without heartbeat and rejects the old worker', async () => {
    const app = setup(); const p = await project(app, 'A'); await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    const job = await claim(app, ['probe'], 'old');
    expect((await call(app, 'POST', `/api/jobs/${job.id}/heartbeat`, { worker_id: 'old', progress: 0.2 }, runner)).statusCode).toBe(200);
    clock.now += 4 * 60 * 1000; expect(await claim(app, ['probe'], 'new')).toBeNull();
    clock.now += 61 * 1000;
    expect((await claim(app, ['probe'], 'new')).id).toBe(job.id);
    expect((await call(app, 'POST', `/api/jobs/${job.id}/heartbeat`, { worker_id: 'old', progress: 0.5 }, runner)).statusCode).toBe(409);
    expect((await call(app, 'POST', `/api/jobs/${job.id}/heartbeat`, { worker_id: 'new', progress: 0.1 }, runner)).statusCode).toBe(200);
  });

  it('folds the whole chain into failed when a predecessor fails', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    const probe = await claim(app, ['probe']);
    expect((await call(app, 'POST', `/api/jobs/${probe.id}/fail`, { worker_id: 'w1', error: 'ffprobe exited 1' }, runner)).statusCode).toBe(200);
    const jobs = await jobsOf(app, video.id);
    expect(jobs.map((j) => [j.kind, j.status, j.error]).sort()).toEqual([
      ['probe', 'failed', 'ffprobe exited 1'], ['proxy', 'failed', '선행 작업 실패'], ['scene_detect', 'failed', '선행 작업 실패'], ['thumbs', 'failed', '선행 작업 실패'],
    ]);
    expect(await claim(app, all)).toBeNull();
  });

  it('enforces put-url prefixes and the worker token boundary', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    expect((await call(app, 'POST', '/api/jobs/claim', { worker_id: 'w', kinds: ['probe'] }, director)).statusCode).toBe(403);
    expect((await call(app, 'POST', '/api/jobs/claim', { worker_id: 'w', kinds: ['probe'] }, agent)).statusCode).toBe(403);
    expect((await call(app, 'GET', '/api/media', undefined, runner)).statusCode).toBe(401);
    expect((await call(app, 'GET', `/api/projects/${p.id}/doc`, undefined, runner)).statusCode).toBe(401);
    const job = await claim(app, ['probe']);
    expect(job.inputs.source).toMatch(/^http/);
    expect((await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key: `proxy/${video.id}.mp4` }, runner)).statusCode).toBe(400);
    expect((await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key: `pts/${video.id}/../../orig/x` }, runner)).statusCode).toBe(400);
    const ok = await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key: `pts/${video.id}.json` }, runner);
    expect(ok.statusCode).toBe(200); expect(ok.json()).toMatchObject({ key: `pts/${video.id}.json` });
    expect((await complete(app, job, { duration: 'long' })).statusCode).toBe(400);
  });

  it('creates the chain on upload and turns scene_detect results into scenes and scene_clip jobs', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    expect((await jobsOf(app, video.id)).map((j) => [j.kind, j.priority, j.status])).toEqual([['probe', 0, 'queued'], ['thumbs', 1, 'queued'], ['proxy', 2, 'queued'], ['scene_detect', 3, 'queued']]);
    await complete(app, await claim(app, ['probe']), probeResult(video.id));
    await complete(app, await claim(app, ['proxy']), proxyResult(video.id));
    const detect = await claim(app, ['scene_detect']); expect(detect.inputs.proxy).toMatch(/^http/);
    expect((await complete(app, detect, { scenes: [{ in_frame: 0, out_frame: 120 }, { in_frame: 120, out_frame: 300 }, { in_frame: 300, out_frame: 600 }] })).statusCode).toBe(200);
    const scenes = (await call(app, 'GET', `/api/media/${video.id}/scenes`)).json();
    expect(scenes.map((s: { in_t: unknown; out_t: unknown }) => [s.in_t, s.out_t])).toEqual([[{ num: 0, den: 60 }, { num: 120, den: 60 }], [{ num: 120, den: 60 }, { num: 300, den: 60 }], [{ num: 300, den: 60 }, { num: 600, den: 60 }]]);
    const clips = (await jobsOf(app, video.id)).filter((j) => j.kind === 'scene_clip');
    expect(clips.map((j) => j.priority)).toEqual([4, 5, 5]);
    const clip = await claim(app, ['scene_clip']);
    expect(clip.args).toMatchObject({ scene_id: scenes[0].id, in_frame: 0, out_frame: 120, height: 360, bitrate: '1M' });
  });

  it('stores result keys that carry a job token and refuses a put-url for another scene or media', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    const putUrl = async (job: { id: string }, key: string) => (await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key }, runner)).statusCode;
    const run = async (kind: string, keys: (job: { id: string }) => string[], foreign: string[], result: (keys: string[]) => object) => {
      const job = await claim(app, [kind]); const own = keys(job);
      for (const key of own) expect(await putUrl(job, key)).toBe(200);
      for (const key of foreign) expect(await putUrl(job, key)).toBe(400);
      expect((await complete(app, job, result(own))).statusCode).toBe(200);
      return own;
    };
    const [pts] = await run('probe', (job) => [`pts/${video.id}.${job.id}.json`], ['pts/other.t.json', `pts/${video.id}-other.json`], ([key]) => ({ ...probeResult(video.id), pts_key: key }));
    const [strip] = await run('thumbs', (job) => [`thumb/${video.id}/${job.id}/000000.jpg`], ['thumb/other/t/000000.jpg'], ([key]) => ({ prefix: key.slice(0, key.lastIndexOf('/') + 1), count: 1, interval: 1 }));
    const [proxy] = await run('proxy', (job) => [`proxy/${video.id}.${job.id}.mp4`], ['proxy/other.t.mp4', `proxy/${video.id}-other.mp4`], ([key]) => ({ ...proxyResult(video.id), key }));
    await complete(app, await claim(app, ['scene_detect']), { scenes: [{ in_frame: 0, out_frame: 300 }, { in_frame: 300, out_frame: 600 }] });
    const [first, second] = (await call(app, 'GET', `/api/media/${video.id}/scenes`)).json() as { id: string }[];
    const [clip, still] = await run('scene_clip', (job) => [`scene/${first.id}.${job.id}.mp4`, `scene/${first.id}.${job.id}.jpg`], [`scene/${second.id}.t.mp4`], ([key, thumb_key]) => ({ key, thumb_key, frames: 300 }));
    const media = await mediaOf(app, video.id);
    expect([media.pts_table_key, JSON.parse(media.proxy).key, media.thumbs_prefix]).toEqual([pts, proxy, strip.slice(0, strip.lastIndexOf('/') + 1)]);
    const scenes = (await call(app, 'GET', `/api/media/${video.id}/scenes`)).json();
    expect([scenes[0].clip_key, scenes[0].thumb_key]).toEqual([clip, still]);
  });

  it('accepts a still image probe without duration and settles the image ready', async () => {
    const app = setup(); const p = await project(app, 'A'); const image = await upload(app, p.id, 'still.png', Buffer.alloc(10, 1));
    const probe = await claim(app, ['probe']); expect(probe.media_id).toBe(image.id);
    const still = { duration: null, width: null, height: null, fps_num: null, fps_den: null, vfr: null, frames: null, codec: null, has_audio: false, audio_codec: null, sample_rate: null };
    expect((await complete(app, probe, still)).statusCode).toBe(200);
    expect((await mediaOf(app, image.id)).status).toBe('ready');
  });

  it('retries a failed media with a new job chain and refuses media that is not failed', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    expect((await fail(app, await claim(app, ['probe']), 'ffprobe exited 1')).statusCode).toBe(200);
    expect((await mediaOf(app, video.id)).status).toBe('failed');
    expect((await call(app, 'POST', `/api/media/${video.id}/retry`, {}, runner)).statusCode).toBe(401);
    expect((await call(app, 'POST', `/api/media/${video.id}/retry`)).statusCode).toBe(200);
    expect((await mediaOf(app, video.id)).status).toBe('transcoding');
    await finish(app, video.id, 'probe', probeResult(video.id));
    await finish(app, video.id, 'proxy', proxyResult(video.id));
    expect((await mediaOf(app, video.id)).status).toBe('ready');
    expect((await jobsOf(app, video.id)).filter((j) => j.kind === 'probe').map((j) => j.status)).toEqual(['failed', 'done']);
    expect((await call(app, 'POST', `/api/media/${video.id}/retry`, {}, director)).statusCode).toBe(409);
  });
});
