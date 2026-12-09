import { afterEach, describe, expect, it } from 'vitest';
import { batch, call, claim, complete, director, finish, probeResult, project, proxyResult, runner, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
type Library = {
  media: { id: string }[]; scenes: { id: string; media: string; thumb_url: string | null; clip_url: string | null }[];
  uses: Record<string, { projectId: string; title: string; from: number; to: number }[]>; jobs: Record<string, { kind: string; progress: number; status: string }>; detecting: string[];
};
const signedKey = (key: string) => `key=${encodeURIComponent(key)}`;

async function video(app: App, projectId: string, name: string) {
  const media = await upload(app, projectId, name, Buffer.from(name));
  await finish(app, media.id, 'probe', probeResult(media.id));
  await finish(app, media.id, 'thumbs', { prefix: `thumb/${media.id}/`, count: 10, interval: 1 });
  await finish(app, media.id, 'proxy', proxyResult(media.id));
  await finish(app, media.id, 'audio_proxy', { key: `proxy/${media.id}.m4a` });
  await finish(app, media.id, 'scene_detect', { scenes: [{ in_frame: 0, out_frame: 300 }, { in_frame: 300, out_frame: 600 }] });
  return media;
}
async function sibling(app: App, categoryId: string, title: string) {
  return (await call(app, 'POST', '/api/projects', { category_id: categoryId, kind: 'longform', title })).json();
}
async function worker(app: App, projectId: string) {
  const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: [projectId] }, director)).json();
  const entered = await call(app, 'GET', new URL(invite.url).pathname, undefined, {});
  return { cookie: String(entered.headers['set-cookie']).split(';')[0] };
}
async function stage(app: App) {
  const main = await project(app, '본편'); const other = await sibling(app, main.category_id, '예고'); const outside = await project(app, '바깥');
  const first = await video(app, main.id, 'first.mp4');
  const clip = await claim(app, ['scene_clip']);
  const clipped = clip.args.scene_id as string;
  await complete(app, clip, { key: `scene/${clipped}.mp4`, thumb_key: `scene/${clipped}.jpg`, frames: 300 });
  const running = await claim(app, ['scene_clip']);
  await call(app, 'POST', `/api/jobs/${running.id}/heartbeat`, { worker_id: 'w1', progress: 0.4 }, runner);
  const second = await video(app, other.id, 'second.mp4');
  const trashed = await video(app, other.id, 'trashed.mp4');
  expect((await call(app, 'DELETE', `/api/media/${trashed.id}`)).statusCode).toBe(200);
  await video(app, outside.id, 'outside.mp4');
  const used = await batch(app, other.id, [
    { op: 'marker.set_beat_grid', args: { bpm: 120, offset_frame: 0 } },
    { op: 'cut.add_from_scene', args: { id: 'c1', scene_id: clipped, slot: { from_marker: 0, to_marker: 4 } } },
  ]);
  expect(used.statusCode).toBe(200);
  return { main, other, outside, first, second, clipped };
}
const libraryOf = async (app: App, categoryId: string, headers?: Record<string, string>) => {
  const response = await call(app, 'GET', `/api/categories/${categoryId}/library`, undefined, headers);
  expect(response.statusCode).toBe(200);
  return { body: response.json() as Library, text: response.body };
};

describe('category library', () => {
  it('returns media, signed scene urls, uses and active jobs in one response, signing one strip frame per unclipped scene', async () => {
    const app = setup(); const { main, other, first, second, clipped } = await stage(app);
    const { body, text } = await libraryOf(app, main.category_id);
    expect(body.media.map((m) => m.id)).toEqual([first.id, second.id]);
    expect(body.scenes).toHaveLength(4);
    expect(new Set(body.scenes.map((s) => s.media))).toEqual(new Set([first.id, second.id]));
    const ready = body.scenes.find((s) => s.id === clipped)!;
    expect(ready.thumb_url).toContain(signedKey(`scene/${clipped}.jpg`));
    expect(ready.clip_url).toContain(signedKey(`scene/${clipped}.mp4`));
    const unclipped = body.scenes.filter((s) => s.id !== clipped);
    expect(unclipped.map((s) => s.clip_url)).toEqual([null, null, null]);
    expect(unclipped.map((s) => s.thumb_url).every((url) => url?.includes('key=thumb%2F'))).toBe(true);
    expect(text.split('key=thumb%2F')).toHaveLength(unclipped.length + 1);
    expect(body.uses).toEqual({ [clipped]: [{ projectId: other.id, title: '예고', from: 1, to: 5 }] });
    expect(body.jobs).toEqual({ [first.id]: { kind: 'scene_clip', progress: 0.4, status: 'running' }, [second.id]: { kind: 'scene_clip', progress: 0, status: 'queued' } });
  });

  it('keeps the invited worker inside the invited projects', async () => {
    const app = setup(); const { main, other, outside, second, clipped } = await stage(app);
    const invited = (await libraryOf(app, main.category_id, await worker(app, other.id))).body;
    expect(invited.media.map((m) => m.id)).toEqual([second.id]);
    expect(new Set(invited.scenes.map((s) => s.media))).toEqual(new Set([second.id]));
    expect(Object.keys(invited.jobs)).toEqual([second.id]);
    expect(invited.uses[clipped].map((use) => use.projectId)).toEqual([other.id]);
    expect((await libraryOf(app, main.category_id, await worker(app, main.id))).body.uses).toEqual({});
    expect((await libraryOf(app, main.category_id, await worker(app, outside.id))).body).toEqual({ media: [], scenes: [], uses: {}, jobs: {}, detecting: [] });
  });

  it('signs the one second strip of a single visible media on demand', async () => {
    const app = setup(); const { other, first, second } = await stage(app);
    const { thumbs } = (await call(app, 'GET', `/api/media/${second.id}/thumbs`)).json() as { thumbs: { t: number; url: string }[] };
    expect(thumbs.map((item) => item.t)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(thumbs[3].url).toContain(signedKey(`thumb/${second.id}/000003.jpg`));
    const invited = await worker(app, other.id);
    expect((await call(app, 'GET', `/api/media/${second.id}/thumbs`, undefined, invited)).statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/media/${first.id}/thumbs`, undefined, await worker(app, (await project(app, '남')).id))).statusCode).toBe(404);
  });
});
