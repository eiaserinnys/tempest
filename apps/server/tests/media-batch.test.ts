import { afterEach, describe, expect, it } from 'vitest';
import { call, director, finish, mediaOf, probeResult, project, proxyResult, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
type Detail = { id: string; url: string; views: { proxy_url: string; thumbs: unknown[] } };

async function video(app: App, projectId: string, name: string) {
  const media = await upload(app, projectId, name, Buffer.from(name), director);
  await finish(app, media.id, 'probe', probeResult(media.id));
  await finish(app, media.id, 'thumbs', { prefix: `thumb/${media.id}/`, count: 4, interval: 1 });
  await finish(app, media.id, 'proxy', proxyResult(media.id));
  return media;
}

describe('batch media lookup for the editor entry', () => {
  it('returns only the visible media, without thumbnail strips, and refuses too many ids', async () => {
    const app = setup(); const mine = await project(app, '초대'); const hidden = await project(app, '바깥');
    const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: [mine.id] }, director)).json();
    const entered = await call(app, 'GET', new URL(invite.url).pathname, undefined, {});
    const worker = { cookie: String(entered.headers['set-cookie']).split(';')[0] };
    const seen = await video(app, mine.id, 'seen.mp4');
    const unseen = await video(app, hidden.id, 'unseen.mp4');
    const media_ids = [seen.id, unseen.id, 'missing'];

    const answered = await call(app, 'POST', '/api/media/details', { media_ids }, worker);
    expect(answered.statusCode).toBe(200);
    const body = answered.json() as { media: Detail[]; detecting: string[] };
    expect(body.media.map((media) => media.id)).toEqual([seen.id]);
    expect(body.detecting).toEqual([seen.id]);
    const full = await mediaOf(app, seen.id) as Detail;
    expect(full.views.thumbs).toHaveLength(4);
    expect(body.media[0]).toEqual({ ...full, views: { ...full.views, thumbs: [] } });
    expect(((await call(app, 'POST', '/api/media/details', { media_ids }, director)).json().media as Detail[]).map((media) => media.id)).toEqual([seen.id, unseen.id]);

    const strips = await call(app, 'POST', '/api/media/thumbs', { media_ids }, worker);
    expect(strips.statusCode).toBe(200);
    expect(strips.json()).toEqual({ thumbs: { [seen.id]: full.views.thumbs } });

    const many = Array.from({ length: 1001 }, (_, index) => `m${index}`);
    for (const url of ['/api/media/details', '/api/media/thumbs']) {
      expect((await call(app, 'POST', url, { media_ids: many }, director)).statusCode).toBe(400);
      expect((await call(app, 'POST', url, { media_ids: many.slice(1) }, director)).statusCode).toBe(200);
    }
  });
});
