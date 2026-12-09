import { afterEach, describe, expect, it } from 'vitest';
import { call, claim, complete, fail, finish, mediaOf, probeResult, project, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const jobsOf = async (app: App, mediaId: string) => (await call(app, 'GET', `/api/media/${mediaId}/jobs`)).json() as { id: string; kind: string; status: string }[];
const peaksOf = (app: App, mediaId: string) => call(app, 'GET', `/api/media/${mediaId}/peaks`);

describe('audio peaks', () => {
  it('chains a peaks job on audio upload and keeps the media ready when that job fails', async () => {
    const app = setup(); const p = await project(app, 'A'); const audio = await upload(app, p.id, 'm.wav', Buffer.alloc(10, 1));
    expect((await jobsOf(app, audio.id)).map((job) => job.kind)).toEqual(['probe', 'music_analyze', 'peaks', 'audio_proxy']);
    await finish(app, audio.id, 'probe', probeResult(audio.id));
    expect((await fail(app, await claim(app, ['peaks']))).statusCode).toBe(200);
    expect((await mediaOf(app, audio.id)).status).toBe('ready');
  });

  it('serves completed peaks from their own route and keeps only the count on the job', async () => {
    const app = setup(); const p = await project(app, 'A'); const audio = await upload(app, p.id, 'm.wav', Buffer.alloc(10, 1));
    await finish(app, audio.id, 'probe', probeResult(audio.id));
    const job = await claim(app, ['peaks']); expect(job.inputs.source).toMatch(/^http/);
    expect((await complete(app, job, { interval: 0.05, peaks: [0.5, 0.25, 1] })).statusCode).toBe(200);
    const served = await peaksOf(app, audio.id);
    expect(served.statusCode).toBe(200);
    expect(served.json()).toEqual({ status: 'ready', interval: 0.05, peaks: [0.5, 0.25, 1] });
    expect((await call(app, 'GET', `/api/jobs/${job.id}`)).json().result).toEqual({ interval: 0.05, count: 3 });
  });

  it('queues peaks once on the first read of a video and does not requeue a failed job', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    await finish(app, video.id, 'probe', probeResult(video.id));
    const first = await peaksOf(app, video.id); const second = await peaksOf(app, video.id);
    expect([first.statusCode, second.statusCode]).toEqual([202, 202]);
    expect(first.json()).toMatchObject({ status: 'pending', job: { kind: 'peaks', media_id: video.id, status: 'queued' } });
    expect(second.json().job.id).toBe(first.json().job.id);
    expect((await jobsOf(app, video.id)).filter((job) => job.kind === 'peaks')).toHaveLength(1);
    const job = await claim(app, ['peaks']); expect(job.id).toBe(first.json().job.id);
    expect((await fail(app, job)).statusCode).toBe(200);
    const after = await peaksOf(app, video.id);
    expect([after.statusCode, after.json()]).toEqual([200, { status: 'failed' }]);
    expect((await jobsOf(app, video.id)).filter((job) => job.kind === 'peaks')).toHaveLength(1);
  });
});
