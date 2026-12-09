import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { batch, call, claim, finish, mediaOf, probeResult, project, setup, shorts50Project, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const jobsOf = async (app: App, mediaId: string) => (await call(app, 'GET', `/api/media/${mediaId}/jobs`)).json() as { kind: string; status: string }[];
const audioProbe = (id: string) => ({ ...probeResult(id, 30), width: null, height: null, fps_num: null, fps_den: null, vfr: null, frames: null, codec: null, pts_key: null });
const signedKey = (key: string) => `key=${encodeURIComponent(key)}`;

async function finishProxy(app: App, mediaId: string) {
  const job = await claim(app, ['audio_proxy']);
  expect(job.media_id).toBe(mediaId);
  const key = `proxy/${mediaId}.${job.id}.m4a`;
  expect((await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key }, { authorization: 'Bearer worker-token' })).statusCode).toBe(200);
  expect((await call(app, 'POST', `/api/jobs/${job.id}/complete`, { worker_id: 'w1', result: { key } }, { authorization: 'Bearer worker-token' })).statusCode).toBe(200);
  return key;
}

describe('audio proxy', () => {
  it('chains a proxy job on a WAV upload, leaves it ready after probe, and serves the finished copy', async () => {
    const app = setup(); const p = await project(app, 'A');
    const wav = await upload(app, p.id, 'm.wav', Buffer.alloc(10, 1));
    expect((await jobsOf(app, wav.id)).map((job) => job.kind)).toContain('audio_proxy');
    expect(await claim(app, ['audio_proxy'])).toBeNull();
    await finish(app, wav.id, 'probe', audioProbe(wav.id));
    const before = await mediaOf(app, wav.id);
    expect([before.status, before.views.audio_proxy_url]).toEqual(['ready', null]);
    const key = await finishProxy(app, wav.id);
    expect((await mediaOf(app, wav.id)).views.audio_proxy_url).toContain(signedKey(key));

    const mp3 = await upload(app, p.id, 'm.mp3', Buffer.alloc(10, 1));
    expect((await jobsOf(app, mp3.id)).map((job) => job.kind)).not.toContain('audio_proxy');
  });

  it('keeps the original as the render input after the copy exists', async () => {
    const app = setup(); const p = await shorts50Project(app, 'Shorts');
    const wav = await upload(app, p.id, 'bgm.wav', Buffer.from('audio-bytes'));
    await finish(app, wav.id, 'probe', audioProbe(wav.id));
    await finishProxy(app, wav.id);
    expect((await batch(app, p.id, [
      { op: 'audio.add_clip', args: { id: 'a1', track: 'A1', media: wav.id, seq_in: 0, seq_out: 100 } },
      { op: 'output.upsert', args: { name: 'main', lang: 'KO' } },
    ])).statusCode).toBe(200);
    expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['main'] })).statusCode).toBe(200);
    const job = await claim(app, ['render']);
    expect(job.inputs[`src:${wav.id}`]).toContain(signedKey(`orig/${wav.id}/bgm.wav`));
  });

  it('queues copies once for ready WAV files uploaded before, skipping MP3 and trashed media', async () => {
    const app = setup({ seed: (file) => {
      const db = new DatabaseSync(file); const dir = new URL('../migrations/', import.meta.url);
      db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
      for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql') && f < '010').sort()) {
        db.exec(readFileSync(new URL(name, dir), 'utf8')); db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
      }
      db.exec("INSERT INTO categories (id, name, created_by) VALUES ('cat', 'c', 'seed'); INSERT INTO projects (id, category_id, kind, title, status) VALUES ('p', 'cat', 'longform', 't', 'open')");
      const insert = db.prepare("INSERT INTO media (id, project_id, name, kind, origin, uploaded_by, size, storage_key, status, trashed_at) VALUES (?, 'p', ?, 'audio', 'upload', 'seed', 1, ?, 'ready', ?)");
      for (const [id, name, trashed] of [['wav', 'old.WAV', null], ['mp3', 'old.mp3', null], ['gone', 'gone.wav', '2026-01-01T00:00:00.000Z']] as const) insert.run(id, name, `orig/${id}/${name}`, trashed);
      db.close();
    } });
    expect((await jobsOf(app, 'wav')).map((job) => [job.kind, job.status])).toEqual([['audio_proxy', 'queued']]);
    expect(await jobsOf(app, 'mp3')).toEqual([]);
    const job = await claim(app, ['audio_proxy']);
    expect(job).toMatchObject({ media_id: 'wav', args: { bitrate: '192k' } });
    expect(job.inputs.source).toContain(signedKey('orig/wav/old.WAV'));
    expect(await claim(app, ['audio_proxy'])).toBeNull();
  });
});
