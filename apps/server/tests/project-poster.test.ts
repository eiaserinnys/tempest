import { afterEach, describe, expect, it } from 'vitest';
import { batch, call, finish, probeResult, project, proxyResult, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });

async function video(app: App, projectId: string, name: string) {
  const media = await upload(app, projectId, name, Buffer.from(name));
  await finish(app, media.id, 'probe', probeResult(media.id));
  await finish(app, media.id, 'thumbs', { prefix: `thumb/${media.id}/`, count: 3, interval: 1 });
  await finish(app, media.id, 'proxy', proxyResult(media.id));
  await finish(app, media.id, 'scene_detect', { scenes: [] });
  return media;
}

describe('project poster', () => {
  it('gives the first cut thumbnail, else the first ready video thumbnail, else nothing in one list response', async () => {
    const app = setup();
    const cut = await project(app, 'cut'); const plain = await project(app, 'plain'); const empty = await project(app, 'empty');
    const earlier = await video(app, cut.id, 'uploaded-first.mp4');
    const opening = await video(app, cut.id, 'opening.mp4');
    expect((await batch(app, cut.id, [
      { op: 'cut.add', args: { id: 'c1', media: earlier.id, src_in_t: t(0), src_out_t: t(1), seq_in: 120 } },
      { op: 'cut.add', args: { id: 'c2', media: opening.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } },
    ])).statusCode).toBe(200);
    const ready = await video(app, plain.id, 'ready.mp4');
    await video(app, plain.id, 'later.mp4');

    const listed = (await call(app, 'GET', '/api/projects')).json() as { id: string; poster_url: string | null }[];
    const key = (id: string) => {
      const url = listed.find((p) => p.id === id)!.poster_url;
      return url && new URL(url).searchParams.get('key');
    };
    expect(key(cut.id)).toBe(`thumb/${opening.id}/000000.jpg`);
    expect(key(plain.id)).toBe(`thumb/${ready.id}/000000.jpg`);
    expect(key(empty.id)).toBeNull();
  });
});
