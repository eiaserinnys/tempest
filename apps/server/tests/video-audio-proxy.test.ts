import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { call, claim, complete, fail, finish, mediaOf, probeResult, project, proxyResult, setup, teardown, upload } from './helpers.js';

afterEach(teardown);
const jobsOf = async (app: ReturnType<typeof setup>, mediaId: string) => (await call(app, 'GET', `/api/media/${mediaId}/jobs`)).json() as { kind: string; status: string }[];

describe('video sound copy', () => {
  it('queues a sound copy job once the probe finds sound, and the video is ready whether that job fails or waits', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    expect((await jobsOf(app, video.id)).map((job) => job.kind)).not.toContain('audio_proxy');
    await finish(app, video.id, 'probe', probeResult(video.id));
    expect((await jobsOf(app, video.id)).map((job) => [job.kind, job.status])).toContainEqual(['audio_proxy', 'queued']);
    await finish(app, video.id, 'thumbs', { prefix: `thumb/${video.id}/`, count: 1, interval: 1 });
    await finish(app, video.id, 'proxy', proxyResult(video.id));
    const waiting = await mediaOf(app, video.id);
    expect([waiting.status, waiting.views.audio_proxy_url]).toEqual(['ready', null]);
    expect((await fail(app, await claim(app, ['audio_proxy']))).statusCode).toBe(200);
    const failed = await mediaOf(app, video.id);
    expect([failed.status, failed.views.audio_proxy_url]).toEqual(['ready', null]);
  });

  it('serves the finished copy', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    await finish(app, video.id, 'probe', probeResult(video.id));
    const job = await claim(app, ['audio_proxy']);
    expect(job.inputs.source).toMatch(/^http/);
    const key = `proxy/${video.id}.${job.id}.m4a`;
    expect((await complete(app, job, { key })).statusCode).toBe(200);
    expect((await mediaOf(app, video.id)).views.audio_proxy_url).toContain(encodeURIComponent(key));
  });

  it('leaves no job and no failure for a video without sound', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    await finish(app, video.id, 'probe', { ...probeResult(video.id), has_audio: false, audio_codec: null, sample_rate: null });
    expect((await jobsOf(app, video.id)).map((job) => job.kind)).not.toContain('audio_proxy');
    expect((await jobsOf(app, video.id)).map((job) => job.status)).not.toContain('failed');
  });

  it('queues copies once for ready videos uploaded before, skipping trashed ones, silent ones and ones that already have a copy', async () => {
    const app = setup({ seed: (file) => {
      const db = new DatabaseSync(file); const dir = new URL('../migrations/', import.meta.url);
      db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
      for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql') && f < '011').sort()) {
        db.exec(readFileSync(new URL(name, dir), 'utf8')); db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
      }
      db.exec("INSERT INTO categories (id, name, created_by) VALUES ('cat', 'c', 'seed'); INSERT INTO projects (id, category_id, kind, title, status) VALUES ('p', 'cat', 'longform', 't', 'open')");
      const insert = db.prepare("INSERT INTO media (id, project_id, name, kind, origin, uploaded_by, size, storage_key, status, trashed_at, audio_proxy_key, probe) VALUES (?, 'p', ?, ?, 'upload', 'seed', 1, ?, ?, ?, ?, ?)");
      const voiced = JSON.stringify({ has_audio: true }); const mute = JSON.stringify({ has_audio: false });
      for (const [id, name, kind, status, trashed, copy, probe] of [
        ['old', 'old.mp4', 'video', 'ready', null, null, voiced], ['gone', 'gone.mp4', 'video', 'ready', '2026-01-01T00:00:00.000Z', null, voiced], ['mute', 'mute.mp4', 'video', 'ready', null, null, mute],
        ['busy', 'busy.mp4', 'video', 'transcoding', null, null, voiced], ['has', 'has.mp4', 'video', 'ready', null, 'proxy/has.m4a', voiced], ['pic', 'pic.png', 'image', 'ready', null, null, voiced],
      ] as const) insert.run(id, name, kind, `orig/${id}/${name}`, status, trashed, copy, probe);
      db.close();
    } });
    expect((await jobsOf(app, 'old')).map((job) => [job.kind, job.status])).toEqual([['audio_proxy', 'queued']]);
    for (const id of ['gone', 'mute', 'busy', 'has', 'pic']) expect(await jobsOf(app, id)).toEqual([]);
    const job = await claim(app, ['audio_proxy']);
    expect(job).toMatchObject({ media_id: 'old', args: { bitrate: '192k' } });
    expect(await claim(app, ['audio_proxy'])).toBeNull();
  });
});
