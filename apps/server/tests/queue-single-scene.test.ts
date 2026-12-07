import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { call, claim, complete, finish, probeResult, project, proxyResult, restart, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const all = ['probe', 'thumbs', 'proxy', 'scene_detect', 'scene_clip'];
type Job = { id: string; kind: string; media_id: string; args: { scene_id?: string } };
const resultOf = (job: Job) => ({
  probe: probeResult(job.media_id), thumbs: { prefix: `thumb/${job.media_id}/`, count: 10, interval: 1 }, proxy: proxyResult(job.media_id),
  scene_detect: { scenes: [{ in_frame: 0, out_frame: 600 }] }, scene_clip: { key: `scene/${job.args.scene_id}.mp4`, thumb_key: `scene/${job.args.scene_id}.jpg`, frames: 600 },
}[job.kind]);

async function threeVideos(app: App) {
  const p = await project(app, 'A'); const ids: string[] = [];
  for (const [name, size] of [['first.mp4', 1000], ['second.mp4', 2000], ['third.mp4', 3000]] as const) ids.push((await upload(app, p.id, name, Buffer.alloc(size, 1))).id);
  return ids;
}
async function drain(app: App) {
  const seen: string[] = [];
  for (let job: Job | null = await claim(app, all); job; job = await claim(app, all)) {
    expect((await complete(app, job, resultOf(job))).statusCode).toBe(200);
    seen.push(`${job.media_id}:${job.kind}`);
  }
  return seen;
}
const chain = (id: string, kinds = all) => kinds.map((kind) => `${id}:${kind}`);
const scenesOf = async (app: App, mediaId: string) => (await call(app, 'GET', `/api/media/${mediaId}/scenes`)).json() as { id: string; in_t: unknown; out_t: unknown }[];

describe('one source at a time', () => {
  it('finishes the whole chain of an upload before starting the next one', async () => {
    const app = setup(); const ids = await threeVideos(app);
    expect(await drain(app)).toEqual(ids.flatMap((id) => chain(id)));
  });

  it('drains a backlog that was probed breadth first one source at a time', async () => {
    const app = setup(); const ids = await threeVideos(app);
    for (const id of ids) await finish(app, id, 'probe', probeResult(id));
    expect(await drain(app)).toEqual(ids.flatMap((id) => chain(id, all.slice(1))));
  });
});

describe('a video without cuts', () => {
  it('becomes one whole scene with its clip job', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.from('v'));
    await finish(app, video.id, 'probe', probeResult(video.id));
    await finish(app, video.id, 'proxy', proxyResult(video.id, 599));
    await finish(app, video.id, 'scene_detect', { scenes: [] });
    const scenes = await scenesOf(app, video.id);
    expect(scenes.map((s) => [s.in_t, s.out_t])).toEqual([[{ num: 0, den: 60 }, { num: 599, den: 60 }]]);
    const clip = await claim(app, ['scene_clip']);
    expect(clip.args).toMatchObject({ scene_id: scenes[0].id, in_frame: 0, out_frame: 599 });
  });

  it('is repaired once for rows finished before, leaving hand edited and deleted sources alone', async () => {
    const proxy = JSON.stringify({ key: 'proxy/x.mp4', width: 1280, height: 720, fps_num: 30000, fps_den: 1001, frames: 300 });
    const seeded = setup({ seed: (file) => {
      const db = new DatabaseSync(file); const dir = new URL('../migrations/', import.meta.url);
      db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
      for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql') && f < '006').sort()) {
        db.exec(readFileSync(new URL(name, dir), 'utf8')); db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
      }
      db.exec("INSERT INTO categories (id, name, created_by) VALUES ('cat', 'c', 'seed'); INSERT INTO projects (id, category_id, kind, title, status) VALUES ('p', 'cat', 'trailer', 't', 'open')");
      for (const [id, scenes] of [['bare', []], ['edited', []], ['emptied', [{ in_frame: 0, out_frame: 300 }]]] as const) {
        db.prepare("INSERT INTO media (id, project_id, name, kind, origin, uploaded_by, size, storage_key, proxy, status) VALUES (?, 'p', ?, 'video', 'upload', 'seed', 1, 'k', ?, 'ready')").run(id, id, proxy);
        db.prepare("INSERT INTO jobs (id, kind, media_id, args, priority, status, result, created_at, updated_at) VALUES (?, 'scene_detect', ?, '{\"detector\":\"adaptive\"}', 3, 'done', ?, 0, 0)").run(`detect-${id}`, id, JSON.stringify({ scenes }));
      }
      db.prepare("INSERT INTO batches (project_id, batch_id, kind, version, ops, touched, by, at) VALUES ('p', 'b', 'apply', 1, ?, '[]', 'seed', '2026-01-01')")
        .run(JSON.stringify([{ op: 'scene.create', args: { id: 's_hand', media: 'edited' } }, { op: 'scene.delete', target_id: 's_hand' }]));
      db.close();
    } });
    const { app } = await restart(seeded);
    const scenes = await scenesOf(app, 'bare');
    expect(scenes.map((s) => [s.in_t, s.out_t])).toEqual([[{ num: 0, den: 30000 }, { num: 300300, den: 30000 }]]);
    expect(await scenesOf(app, 'edited')).toEqual([]);
    expect(await scenesOf(app, 'emptied')).toEqual([]);
    const clip = await claim(app, ['scene_clip']);
    expect(clip).toMatchObject({ media_id: 'bare', args: { scene_id: scenes[0].id, in_frame: 0, out_frame: 300, height: 360, bitrate: '1M' } });
    expect(await claim(app, ['scene_clip'])).toBeNull();
  });
});

type Shown = { thumb_url: string | null; clip_url: string | null };
const signedKey = (key: string) => `key=${encodeURIComponent(key)}`;
const libraryOf = async (app: App, categoryId: string) => (await call(app, 'GET', `/api/categories/${categoryId}/library`)).json() as { scenes: Shown[]; detecting: string[]; jobs: Record<string, { kind: string }> };

async function uploaded(app: App) {
  const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.from('v'));
  await finish(app, video.id, 'probe', probeResult(video.id));
  await finish(app, video.id, 'thumbs', { prefix: `thumb/${video.id}/`, count: 10, interval: 1 });
  return { categoryId: p.category_id as string, id: video.id as string };
}

describe('scenes whose clips are not made yet', () => {
  it('show the strip frame at their middle until the clip arrives', async () => {
    const app = setup(); const { categoryId, id } = await uploaded(app);
    await finish(app, id, 'proxy', proxyResult(id));
    await finish(app, id, 'scene_detect', { scenes: [{ in_frame: 0, out_frame: 600 }] });
    const shown = async () => [(await libraryOf(app, categoryId)).scenes[0], (await call(app, 'GET', `/api/media/${id}`)).json().views.scenes[0] as Shown];
    for (const scene of await shown()) {
      expect(scene?.thumb_url).toContain(signedKey(`thumb/${id}/000005.jpg`));
      expect(scene?.clip_url).toBeNull();
    }
    const clip = await claim(app, ['scene_clip']);
    await complete(app, clip, { key: `scene/${clip.args.scene_id}.mp4`, thumb_key: `scene/${clip.args.scene_id}.jpg`, frames: 600 });
    for (const scene of await shown()) {
      expect(scene.thumb_url).toContain(signedKey(`scene/${clip.args.scene_id}.jpg`));
      expect(scene.clip_url).toContain(signedKey(`scene/${clip.args.scene_id}.mp4`));
    }
  });

  it('are announced as being detected while scene detection waits or runs behind another job', async () => {
    const app = setup(); const { categoryId, id } = await uploaded(app);
    const proxy = await claim(app, ['proxy']);
    const during = await libraryOf(app, categoryId);
    expect(during.jobs[id].kind).toBe('proxy');
    expect(during.detecting).toEqual([id]);
    await complete(app, proxy, proxyResult(id));
    const detect = await claim(app, ['scene_detect']);
    expect((await libraryOf(app, categoryId)).detecting).toEqual([id]);
    await complete(app, detect, { scenes: [] });
    expect((await libraryOf(app, categoryId)).detecting).toEqual([]);
  });
});
