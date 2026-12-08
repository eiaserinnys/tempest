import { afterEach, describe, expect, it } from 'vitest';
import { batch, call, claim, complete, director, probeResult, project, proxyResult, restart, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
type Scene = { id: string; media: string; rev: number; liked: boolean };

async function detected() {
  const app = setup(); const p = await project(app, 'A');
  const media = await upload(app, p.id, 'v.mp4', Buffer.from('video'));
  await complete(app, await claim(app, ['probe']), probeResult(media.id));
  await complete(app, await claim(app, ['proxy']), proxyResult(media.id));
  await complete(app, await claim(app, ['scene_detect']), { scenes: [[0, 120], [120, 300], [300, 600]].map(([a, b]) => ({ in_frame: a, out_frame: b })) });
  const id = media.id as string;
  const scenes = async (on: App = app) => (await call(on, 'GET', `/api/media/${id}/scenes`)).json() as Scene[];
  const like = (sceneId: string, liked: boolean, headers?: Record<string, string>) => call(app, 'PUT', `/api/scenes/${sceneId}/like`, { liked }, headers);
  return { app, p, id, scenes, like };
}

async function readings(app: App, categoryId: string, mediaId: string, sceneId: string) {
  const bodies = [
    (await call(app, 'GET', `/api/media/${mediaId}/scenes`)).json() as Scene[],
    (await call(app, 'GET', `/api/scenes?source=${mediaId}`)).json() as Scene[],
    (await call(app, 'GET', `/api/categories/${categoryId}/library`)).json().scenes as Scene[],
  ];
  return bodies.map((list) => list.find((s) => s.id === sceneId)?.liked);
}

describe('scene like', () => {
  it('is read by all three scene responses without touching the scene rev and survives a restart', async () => {
    const { app, p, id, scenes, like } = await detected();
    const [first] = await scenes();
    const on = await like(first.id, true);
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ id: first.id, rev: first.rev, liked: true });
    expect(await readings(app, p.category_id, id, first.id)).toEqual([true, true, true]);
    expect((await scenes())[0].rev).toBe(first.rev);
    const next = (await restart(app)).app;
    expect(await readings(next, p.category_id, id, first.id)).toEqual([true, true, true]);
    expect((await call(next, 'PUT', `/api/scenes/${first.id}/like`, { liked: false })).statusCode).toBe(200);
    expect(await readings(next, p.category_id, id, first.id)).toEqual([false, false, false]);
  });

  it('refuses an invited worker and an unknown scene', async () => {
    const { app, p, scenes, like } = await detected();
    const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: [p.id] }, director)).json();
    const entered = await call(app, 'GET', new URL(invite.url).pathname, undefined, {});
    const worker = { cookie: String(entered.headers['set-cookie']).split(';')[0] };
    const [first] = await scenes();
    expect((await like(first.id, true, worker)).statusCode).toBe(403);
    expect((await scenes())[0].liked).toBe(false);
    expect((await like('s_missing', true)).statusCode).toBe(404);
  });

  it('is copied by split and kept by merge when either side has it', async () => {
    const { app, p, scenes, like } = await detected();
    const [a, b, c] = await scenes();
    await like(a.id, true);
    expect((await batch(app, p.id, [{ op: 'scene.split', target_id: a.id, args: { at_t: { num: 60, den: 60 } } }])).statusCode).toBe(200);
    const split = await scenes();
    expect(split.map((s) => s.liked)).toEqual([true, true, false, false]);
    await like(c.id, true);
    expect((await batch(app, p.id, [{ op: 'scene.merge', target_id: b.id, args: { other_id: c.id } }])).statusCode).toBe(200);
    expect((await scenes()).find((s) => s.id === b.id)?.liked).toBe(true);
  });

  it('makes scene detection ask for force and stays on the scene', async () => {
    const { app, id, scenes, like } = await detected();
    const [first] = await scenes();
    await like(first.id, true);
    expect((await call(app, 'POST', `/api/media/${id}/scene_detect`, {})).statusCode).toBe(409);
    expect((await scenes()).find((s) => s.id === first.id)?.liked).toBe(true);
  });
});
