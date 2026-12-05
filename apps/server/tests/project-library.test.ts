import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { batch, call, claim, complete, director, finish, probeResult, project, proxyResult, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
type Row = { id: string; created_at: number | null; added_by: string; added_at: number; used: boolean };

async function worker(app: App, projectId: string) {
  const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: [projectId] }, director)).json();
  const entered = await call(app, 'GET', new URL(invite.url).pathname, undefined, {});
  return { cookie: String(entered.headers['set-cookie']).split(';')[0] };
}
async function detected(app: App, projectId: string, name: string) {
  const media = await upload(app, projectId, name, Buffer.from(name), await worker(app, projectId));
  await complete(app, await claim(app, ['probe']), probeResult(media.id));
  await complete(app, await claim(app, ['proxy']), proxyResult(media.id));
  await complete(app, await claim(app, ['scene_detect']), { scenes: [{ in_frame: 0, out_frame: 600 }] });
  return media;
}
const library = async (app: App, projectId: string) => (await call(app, 'GET', `/api/projects/${projectId}/library`)).json() as Row[];
const sceneSources = async (app: App, projectId: string) =>
  ((await call(app, 'GET', `/api/scenes?library=${projectId}&limit=5000`)).json() as { media: string }[]).map((s) => s.media).sort();
async function pictured(app: App, projectId: string, name: string, scenes: { in_frame: number; out_frame: number }[]) {
  const media = await upload(app, projectId, name, Buffer.from(name));
  await finish(app, media.id, 'probe', probeResult(media.id, 14));
  await finish(app, media.id, 'thumbs', { prefix: `thumb/${media.id}/`, count: 14, interval: 1 });
  await finish(app, media.id, 'proxy', proxyResult(media.id, 840));
  await finish(app, media.id, 'scene_detect', { scenes });
  for (const _ of scenes) {
    const job = await claim(app, ['scene_clip']);
    expect((await complete(app, job, { key: `scene/${job.args.scene_id}.mp4`, thumb_key: `scene/${media.id}/${job.args.in_frame}.jpg`, frames: 1 })).statusCode).toBe(200);
  }
  return media;
}
const cut = (mediaId: string) => ({ op: 'cut.add', args: { id: 'c1', media: mediaId, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } });

describe('project library', () => {
  it('library-add-remove: holds only the picked sources and their scenes', async () => {
    const app = setup(); const p = await project(app, 'A');
    const a = await detected(app, p.id, 'a.mp4'); const b = await detected(app, p.id, 'b.mp4'); await detected(app, p.id, 'c.mp4');
    const url = `/api/projects/${p.id}/library`;
    const added = await call(app, 'POST', url, { media_ids: [a.id, b.id] });
    expect(added.statusCode).toBe(200); expect(added.json()).toEqual({ added: 2 });
    expect((await call(app, 'POST', url, { media_ids: [a.id] })).json()).toEqual({ added: 0 });
    const rows = await library(app, p.id);
    expect(rows.map((m) => m.id).sort()).toEqual([a.id, b.id].sort());
    for (const row of rows) expect(row).toMatchObject({ created_at: expect.any(Number), added_by: 'agent:test', added_at: expect.any(Number), used: false });
    expect(await sceneSources(app, p.id)).toEqual([a.id, b.id].sort());

    const removed = await call(app, 'DELETE', `${url}/${a.id}`);
    expect(removed.statusCode).toBe(200); expect(removed.json()).toEqual({ removed: true });
    expect((await library(app, p.id)).map((m) => m.id)).toEqual([b.id]);
    expect(await sceneSources(app, p.id)).toEqual([b.id]);
    expect((await call(app, 'POST', url, { media_ids: ['missing'] })).statusCode).toBe(404);
  });

  it('library-used: a batch adds the source, which stays after its cut is deleted', async () => {
    const app = setup(); const p = await project(app, 'A'); const media = await detected(app, p.id, 'a.mp4');
    const [scene] = (await call(app, 'GET', `/api/media/${media.id}/scenes`)).json() as { id: string }[];
    expect(await library(app, p.id)).toEqual([]);
    expect((await batch(app, p.id, [{ op: 'cut.add_from_scene', args: { id: 'c1', scene_id: scene.id, seq_in: 0 } }])).statusCode).toBe(200);
    expect(await library(app, p.id)).toEqual([expect.objectContaining({ id: media.id, used: true })]);
    const url = `/api/projects/${p.id}/library/${media.id}`;
    const refused = await call(app, 'DELETE', url);
    expect(refused.statusCode).toBe(409); expect(refused.json()).toMatchObject({ used: true });
    expect((await batch(app, p.id, [{ op: 'cut.remove', target_id: 'c1' }])).statusCode).toBe(200);
    expect(await library(app, p.id)).toEqual([expect.objectContaining({ id: media.id, used: false })]);
    expect((await call(app, 'DELETE', url)).statusCode).toBe(200);
    expect(await library(app, p.id)).toEqual([]);
  });

  it('library-upload: adds a director upload and leaves an invited worker upload out', async () => {
    const app = setup(); const p = await project(app, 'A');
    const mine = await upload(app, p.id, 'mine.mp4', Buffer.from('mine'), director);
    await upload(app, p.id, 'theirs.mp4', Buffer.from('theirs'), await worker(app, p.id));
    expect((await library(app, p.id)).map((m) => m.id)).toEqual([mine.id]);
  });

  it('library-poster: shows the middle scene picture, else the middle second picture, else nothing', async () => {
    const app = setup(); const p = await project(app, 'A');
    const scened = await pictured(app, p.id, 'scened.mp4', [{ in_frame: 0, out_frame: 240 }, { in_frame: 240, out_frame: 600 }, { in_frame: 600, out_frame: 840 }]);
    const plain = await pictured(app, p.id, 'plain.mp4', []);
    const bare = await upload(app, p.id, 'bare.mp4', Buffer.from('bare'));
    const rows = (await call(app, 'GET', `/api/projects/${p.id}/library`)).json() as { id: string; poster_url: string | null }[];
    const key = (id: string) => {
      const url = rows.find((row) => row.id === id)!.poster_url;
      return url && new URL(url).searchParams.get('key');
    };
    expect(key(scened.id)).toBe(`scene/${scened.id}/240.jpg`);
    expect(key(plain.id)).toBe(`thumb/${plain.id}/000007.jpg`);
    expect(key(bare.id)).toBeNull();
  });

  it('library-migration: puts the sources of existing cuts into the library', async () => {
    const earlier = ['001_initial.sql', '002_jobs_scenes_docs.sql', '003_render_prproj.sql'];
    const draft = setup(); const source = await project(draft, 'draft');
    const sample = await upload(draft, source.id, 'sample.mp4', Buffer.from('sample'));
    expect((await batch(draft, source.id, [cut(sample.id)])).statusCode).toBe(200);
    const doc = (await call(draft, 'GET', `/api/projects/${source.id}/doc`)).json().doc;
    delete doc.project; doc.cuts[0].media = 'm-cut';

    const app = setup({ seed: (file) => {
      const db = new DatabaseSync(file);
      db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
      for (const name of earlier) {
        db.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
        db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
      }
      db.exec("INSERT INTO categories VALUES ('cat', 'old', 'x'); INSERT INTO projects (id, category_id, kind, title, status) VALUES ('p-old', 'cat', 'trailer', 'old', 'active')");
      const media = db.prepare("INSERT INTO media (id, project_id, name, kind, origin, uploaded_by, size, storage_key, status) VALUES (?, 'p-old', ?, 'video', 'upload', 'x', 1, ?, 'ready')");
      for (const id of ['m-cut', 'm-unused']) media.run(id, `${id}.mp4`, `orig/${id}`);
      db.exec("INSERT INTO jobs (id, kind, media_id, priority, status, created_at, updated_at) VALUES ('j2', 'proxy', 'm-cut', 1, 'done', 2000, 2000), ('j1', 'probe', 'm-cut', 1, 'done', 1000, 1000)");
      db.prepare("INSERT INTO edit_docs (project_id, version, json) VALUES ('p-old', 1, ?)").run(JSON.stringify(doc));
      db.close();
    } });
    expect(await library(app, 'p-old')).toEqual([expect.objectContaining({ id: 'm-cut', added_by: 'migration', created_at: 1000, used: true })]);
    expect((await call(app, 'GET', '/api/media/m-unused')).json().created_at).toBeNull();
  });
});
