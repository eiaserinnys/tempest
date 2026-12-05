import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, claim, complete, probeResult, project, proxyResult, setup, teardown, upload } from './helpers.js';

afterEach(teardown);
type Scene = { id: string; rev: number; in_t: { num: number; den: number }; out_t: { num: number; den: number }; label: string | null; tags: string[] };
async function detected(app: ReturnType<typeof setup>, projectId: string, name: string, cuts: number[], frames: number) {
  const media = await upload(app, projectId, name, Buffer.from(name));
  await complete(app, await claim(app, ['probe']), probeResult(media.id, frames / 60));
  await complete(app, await claim(app, ['proxy']), proxyResult(media.id, frames));
  const bounds = [0, ...cuts, frames];
  await complete(app, await claim(app, ['scene_detect']), { scenes: bounds.slice(1).map((out, i) => ({ in_frame: bounds[i], out_frame: out })) });
  return media;
}
const scenesOf = async (app: ReturnType<typeof setup>, mediaId: string) => (await call(app, 'GET', `/api/media/${mediaId}/scenes`)).json() as Scene[];
const queuedClips = async (app: ReturnType<typeof setup>, mediaId: string) => ((await call(app, 'GET', `/api/media/${mediaId}/jobs`)).json() as { kind: string; status: string; args: { scene_id: string } }[]).filter((j) => j.kind === 'scene_clip' && j.status === 'queued').map((j) => j.args.scene_id);

describe('scenes', () => {
  it('splits and merges with rev bumps and new scene_clip jobs', async () => {
    const app = setup(); const p = await project(app, 'A'); const media = await detected(app, p.id, 'v.mp4', [120, 300], 600);
    const [s0, s1, s2] = await scenesOf(app, media.id); const before = (await queuedClips(app, media.id)).length;
    const split = await batch(app, p.id, [{ op: 'scene.split', target_id: s0.id, expected_rev: 1, args: { at_t: { num: 1, den: 1 } } }]);
    expect(split.statusCode).toBe(200);
    const afterSplit = await scenesOf(app, media.id); expect(afterSplit).toHaveLength(4);
    const created = afterSplit.find((s) => ![s0.id, s1.id, s2.id].includes(s.id))!;
    expect(afterSplit.find((s) => s.id === s0.id)).toMatchObject({ rev: 2, out_t: { num: 1, den: 1 } });
    expect(created.rev).toBe(1);
    expect((await queuedClips(app, media.id)).slice(before)).toEqual(expect.arrayContaining([s0.id, created.id]));
    const merge = await batch(app, p.id, [{ op: 'scene.merge', target_id: s1.id, expected_rev: 1, args: { other_id: s2.id } }]);
    expect(merge.statusCode).toBe(200);
    const merged = await scenesOf(app, media.id);
    expect(merged).toHaveLength(3); expect(merged.find((s) => s.id === s1.id)).toMatchObject({ rev: 2, out_t: { num: 600, den: 60 } });
    expect((await queuedClips(app, media.id)).filter((id) => id === s1.id).length).toBeGreaterThanOrEqual(2);
    expect((await batch(app, p.id, [{ op: 'scene.label', target_id: s1.id, expected_rev: 1, args: { label: 'x' } }])).statusCode).toBe(409);
  });

  it('labels a scene created in the same batch', async () => {
    const app = setup(); const p = await project(app, 'A'); const media = await detected(app, p.id, 'v.mp4', [120], 300);
    const res = await batch(app, p.id, [
      { op: 'scene.create', args: { id: 's-new', media: media.id, in_t: { num: 0, den: 1 }, out_t: { num: 1, den: 1 } } },
      { op: 'scene.label', target_id: 's-new', args: { label: '새 장면' } },
    ]);
    expect(res.statusCode).toBe(200);
    expect((await scenesOf(app, media.id)).find((s) => s.id === 's-new')).toMatchObject({ label: '새 장면' });
  });

  it('searches 1000 scenes in under a second', async () => {
    const app = setup(); const p = await project(app, 'A');
    const media = await detected(app, p.id, 'long.mp4', Array.from({ length: 999 }, (_, i) => (i + 1) * 30), 30000);
    const scenes = await scenesOf(app, media.id); expect(scenes).toHaveLength(1000);
    const ops = scenes.slice(0, 50).map((s, i) => ({ op: 'scene.label', target_id: s.id, expected_rev: 1, args: { label: i % 2 ? '보스 돌진' : '평원', tags: i % 5 ? ['액션'] : ['액션', '보스'] } }));
    expect((await batch(app, p.id, ops)).statusCode).toBe(200);
    const started = performance.now();
    const found = await call(app, 'GET', `/api/scenes?tags=${encodeURIComponent('액션,보스')}&text=${encodeURIComponent('보스')}&project=${p.id}&min_len=0.1&max_len=1`);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(found.statusCode).toBe(200);
    expect(found.json().map((s: Scene) => s.id).sort()).toEqual(scenes.slice(0, 50).filter((_, i) => i % 5 === 0).map((s) => s.id).sort());
  });
});

describe('scene_detect arguments', () => {
  type Job = { kind: string; args: Record<string, unknown> };
  const detectJobs = async (app: ReturnType<typeof setup>, mediaId: string) => ((await call(app, 'GET', `/api/media/${mediaId}/jobs`)).json() as Job[]).filter((j) => j.kind === 'scene_detect');
  const tuned = { adaptive_threshold: 3.5, min_scene_len: 30, same_picture: 0.7 };
  const defaults = { detector: 'adaptive', adaptive_threshold: 2.5, min_scene_len: 15, same_picture: 0.65 };
  async function media() {
    const app = setup(); const p = await project(app, 'A');
    return { app, id: (await detected(app, p.id, 'v.mp4', [120], 300)).id as string };
  }

  it('queues the default arguments', async () => {
    const { app, id } = await media();
    expect((await call(app, 'POST', `/api/media/${id}/scene_detect`, {})).json().job.args).toEqual(defaults);
  });

  it('queues the given arguments over HTTP', async () => {
    const { app, id } = await media();
    expect((await call(app, 'POST', `/api/media/${id}/scene_detect`, tuned)).json().job.args).toEqual({ ...defaults, ...tuned });
  });

  it('queues the given arguments through the MCP tool', async () => {
    const { app, id } = await media();
    const response = await app.inject({
      method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scene_detect', arguments: { media_id: id, ...tuned } } },
      headers: { ...agent, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    });
    expect(response.json().result.isError).toBeFalsy();
    expect((await detectJobs(app, id)).map((j) => j.args)).toContainEqual({ ...defaults, ...tuned });
  });

  it('refuses out of range arguments without queueing a job', async () => {
    const { app, id } = await media(); const before = (await detectJobs(app, id)).length;
    for (const bad of [{ same_picture: 1.5 }, { adaptive_threshold: 0.5 }, { min_scene_len: 1.5 }]) {
      expect((await call(app, 'POST', `/api/media/${id}/scene_detect`, bad)).statusCode).toBe(400);
    }
    expect(await detectJobs(app, id)).toHaveLength(before);
  });
});

describe('scene_detect after hand edits', () => {
  async function media() {
    const app = setup(); const p = await project(app, 'A');
    const { id } = await detected(app, p.id, 'v.mp4', [120, 300], 600);
    const jobs = async () => ((await call(app, 'GET', `/api/media/${id}/jobs`)).json() as { kind: string }[]).filter((j) => j.kind === 'scene_detect').length;
    const detect = (body = {}) => call(app, 'POST', `/api/media/${id}/scene_detect`, body);
    return { app, p, jobs, detect, scenes: await scenesOf(app, id) };
  }
  const at = (frame: number) => ({ num: frame, den: 60 });
  const moveBoundary = ([a, b]: Scene[]) => [{ op: 'scene.update', target_id: a.id, args: { out_t: at(150) } }, { op: 'scene.update', target_id: b.id, args: { in_t: at(150) } }];

  it.each([
    ['moving a boundary', moveBoundary],
    ['splitting', ([, b]: Scene[]) => [{ op: 'scene.split', target_id: b.id, args: { at_t: at(200) } }]],
    ['merging', ([a, b]: Scene[]) => [{ op: 'scene.merge', target_id: a.id, args: { other_id: b.id } }]],
    ['removing a middle scene', ([, b]: Scene[]) => [{ op: 'scene.remove', target_id: b.id }]],
  ])('needs force after %s', async (_name, edit) => {
    const { app, p, jobs, detect, scenes } = await media();
    expect((await batch(app, p.id, edit(scenes))).statusCode).toBe(200);
    const before = await jobs();
    expect((await detect()).statusCode).toBe(409);
    expect(await jobs()).toBe(before);
    expect((await detect({ force: true })).statusCode).toBe(202);
    expect(await jobs()).toBe(before + 1);
  });

  it('no longer needs force after the edit is undone', async () => {
    const { app, p, detect, scenes } = await media();
    expect((await batch(app, p.id, moveBoundary(scenes), agent, 'move')).statusCode).toBe(200);
    expect((await detect()).statusCode).toBe(409);
    expect((await call(app, 'POST', `/api/projects/${p.id}/history/undo`, { batch_id: 'move' })).statusCode).toBe(200);
    expect((await detect()).statusCode).toBe(202);
  });

  it('queues without force when the detector result is untouched', async () => {
    const { detect } = await media();
    expect((await detect()).statusCode).toBe(202);
  });
});
