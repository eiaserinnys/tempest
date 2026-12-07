import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, claim, complete, fail, probeResult, project, proxyResult, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
type Time = { num: number; den: number };
type Scene = { id: string; rev: number; in_t: Time; out_t: Time; clip_key: string | null; thumb_key: string | null };
const at = (frame: number) => ({ num: frame, den: 60 });
const clipOf = (job: { args: { scene_id: string } }) => ({ key: `scene/${job.args.scene_id}.mp4`, thumb_key: `scene/${job.args.scene_id}.jpg`, frames: 60 });
const scenesOf = async (app: App, mediaId: string) => (await call(app, 'GET', `/api/media/${mediaId}/scenes`)).json() as Scene[];
const keys = (scene: Scene | undefined) => [scene?.clip_key, scene?.thumb_key];

async function clipAll(app: App) {
  for (let job = await claim(app, ['scene_clip']); job; job = await claim(app, ['scene_clip'])) await complete(app, job, clipOf(job));
}
async function clipped() {
  const app = setup(); const p = await project(app, 'A');
  const media = await upload(app, p.id, 'v.mp4', Buffer.from('video'));
  await complete(app, await claim(app, ['probe']), probeResult(media.id));
  await complete(app, await claim(app, ['proxy']), proxyResult(media.id));
  await complete(app, await claim(app, ['scene_detect']), { scenes: [[0, 120], [120, 300], [300, 600]].map(([a, b]) => ({ in_frame: a, out_frame: b })) });
  await clipAll(app);
  const id = media.id as string; const scenes = await scenesOf(app, id);
  const detect = (body: object = {}) => call(app, 'POST', `/api/media/${id}/scene_detect`, body);
  const move = ([a, b]: Scene[], frame: number, batchId?: string) => batch(app, p.id, [{ op: 'scene.update', target_id: a.id, args: { out_t: at(frame) } }, { op: 'scene.update', target_id: b.id, args: { in_t: at(frame) } }], agent, batchId);
  return { app, p, id, scenes, detect, move };
}

describe('hand edited scene boundaries', () => {
  it('drop the old clip and thumbnail of every scene whose range changed, including on undo', async () => {
    const { app, p, id, scenes: [a, b, c], move } = await clipped();
    expect(keys(a)).toEqual([`scene/${a.id}.mp4`, `scene/${a.id}.jpg`]);
    expect((await move([a, b], 150, 'move')).statusCode).toBe(200);
    let now = await scenesOf(app, id);
    expect([keys(now[0]), keys(now[1])]).toEqual([[null, null], [null, null]]);
    expect(keys(now[2])).toEqual(keys(c));
    await clipAll(app);
    expect((await call(app, 'POST', `/api/projects/${p.id}/history/undo`, { batch_id: 'move' })).statusCode).toBe(200);
    now = await scenesOf(app, id);
    expect([keys(now[0]), keys(now[1])]).toEqual([[null, null], [null, null]]);
    await clipAll(app);
    await batch(app, p.id, [{ op: 'scene.split', target_id: c.id, args: { at_t: at(450) } }]);
    expect(keys((await scenesOf(app, id)).find((s) => s.id === c.id))).toEqual([null, null]);
    await clipAll(app);
    await batch(app, p.id, [{ op: 'scene.merge', target_id: a.id, args: { other_id: b.id } }]);
    expect(keys((await scenesOf(app, id))[0])).toEqual([null, null]);
  });

  it('can be clipped even after the last scene detection failed', async () => {
    const { app, scenes, detect, move } = await clipped();
    expect((await detect()).statusCode).toBe(202);
    await fail(app, await claim(app, ['scene_detect']));
    await move(scenes, 150);
    expect((await claim(app, ['scene_clip']))?.args.scene_id).toBe(scenes[0].id);
  });

  it('ignore a clip made for an older range but keep one made before a label only edit', async () => {
    const { app, p, id, scenes, move } = await clipped();
    await move(scenes, 150);
    const stale = await claim(app, ['scene_clip']);
    await move(await scenesOf(app, id), 180);
    await complete(app, stale, clipOf(stale));
    expect(keys((await scenesOf(app, id))[0])).toEqual([null, null]);
    await batch(app, p.id, [{ op: 'scene.label', target_id: scenes[0].id, args: { label: '새 이름' } }]);
    await clipAll(app);
    expect(keys((await scenesOf(app, id))[0])).toEqual([`scene/${scenes[0].id}.mp4`, `scene/${scenes[0].id}.jpg`]);
  });
});

describe('scene_detect modes', () => {
  it('replaces the scenes with one whole scene at once, guarded by force and undoable', async () => {
    const { app, p, id, scenes, detect } = await clipped();
    await batch(app, p.id, [{ op: 'scene.label', target_id: scenes[1].id, args: { label: '보스' } }]);
    const refused = await detect({ mode: 'single' });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ scenes: 1, has_gap: false });
    expect(await scenesOf(app, id)).toHaveLength(3);
    const done = await detect({ mode: 'single', force: true });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ mode: 'single', scenes: [{ in_t: at(0), out_t: at(600) }] });
    const now = await scenesOf(app, id);
    expect(now.map((s) => [s.in_t, s.out_t])).toEqual([[at(0), at(600)]]);
    expect((await claim(app, ['scene_clip']))?.args.scene_id).toBe(now[0].id);
    expect((await call(app, 'POST', `/api/projects/${p.id}/history/undo`, { batch_id: done.json().batch_id })).statusCode).toBe(200);
    expect((await scenesOf(app, id)).map((s) => s.id)).toEqual(scenes.map((s) => s.id));
  });

  it('says when only a gap protects the scenes and keeps adaptive as the queued default', async () => {
    const { app, p, scenes, detect } = await clipped();
    await batch(app, p.id, [{ op: 'scene.remove', target_id: scenes[1].id }]);
    expect((await detect()).json()).toMatchObject({ scenes: 0, has_gap: true });
    const queued = await detect({ force: true });
    expect(queued.statusCode).toBe(202);
    expect(queued.json()).toMatchObject({ mode: 'adaptive', job: { kind: 'scene_detect', args: { detector: 'adaptive' } } });
    expect(queued.json().job.args).not.toHaveProperty('mode');
  });

  it('queues a lull detection with detector lull and rejects unknown modes', async () => {
    const { detect } = await clipped();
    const queued = await detect({ mode: 'lull', force: true });
    expect(queued.statusCode).toBe(202);
    expect(queued.json()).toMatchObject({ mode: 'lull', job: { kind: 'scene_detect', args: { detector: 'lull' } } });
    expect(queued.json().job.args).not.toHaveProperty('mode');
    expect((await detect({ mode: 'sparkle', force: true })).statusCode).toBe(400);
  });

  it('refuses a whole scene when the length of the source is unknown', async () => {
    const app = setup(); const p = await project(app, 'A'); const media = await upload(app, p.id, 'v.mp4', Buffer.from('video'));
    expect((await call(app, 'POST', `/api/media/${media.id}/scene_detect`, { mode: 'single' })).statusCode).toBe(409);
  });

  it('leaves timeline cuts alone and still renders after every kind of resplit', async () => {
    const { app, p, id, scenes, detect, move } = await clipped();
    await batch(app, p.id, [
      { op: 'cut.add_from_scene', args: { id: 'c1', scene_id: scenes[1].id, seq_in: 0 } },
      { op: 'output.upsert', args: { name: 'main', lang: 'KO' } },
    ]);
    const cut = async () => { const { cuts: [c] } = (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc; return [c.src_in_t, c.src_out_t, c.seq_in, c.seq_out]; };
    const before = await cut();
    await move(await scenesOf(app, id), 150);
    await batch(app, p.id, [{ op: 'scene.split', target_id: scenes[1].id, args: { at_t: at(200) } }]);
    await batch(app, p.id, [{ op: 'scene.merge', target_id: scenes[0].id, args: { other_id: scenes[1].id } }]);
    expect((await detect({ mode: 'single', force: true })).statusCode).toBe(200);
    expect((await detect({ mode: 'adaptive', force: true })).statusCode).toBe(202);
    await complete(app, await claim(app, ['scene_detect']), { scenes: [{ in_frame: 0, out_frame: 400 }, { in_frame: 400, out_frame: 600 }] });
    expect(await cut()).toEqual(before);
    expect((await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['main'] })).statusCode).toBe(200);
  });
});
