import { afterEach, describe, expect, it } from 'vitest';
import { batch, call, claim, complete, director, probeResult, project, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
const pathOf = (url: string) => new URL(url).pathname;

async function worker(app: App, projectIds: string[]) {
  const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: projectIds }, director)).json();
  const entered = await call(app, 'GET', pathOf(invite.url), undefined, {});
  return { cookie: String(entered.headers['set-cookie']).split(';')[0] };
}
const ids = (list: { id: string }[]) => list.map((m) => m.id);

describe('trash and restore media', () => {
  it('hides trashed media from the media list, scene search and library, and brings it back on restore', async () => {
    const app = setup(); const p = await project(app, 'A');
    const media = await upload(app, p.id, 'take.mp4', Buffer.from('take'));
    const job = await claim(app, ['probe']); await complete(app, job, probeResult(media.id));
    expect(ids((await call(app, 'GET', `/api/media?project_id=${p.id}`)).json())).toEqual([media.id]);
    expect(ids((await call(app, 'GET', `/api/projects/${p.id}/library`)).json())).toEqual([media.id]);

    const trashed = await call(app, 'DELETE', `/api/media/${media.id}`);
    expect(trashed.statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/media?project_id=${p.id}`)).json()).toEqual([]);
    expect((await call(app, 'GET', `/api/projects/${p.id}/library`)).json()).toEqual([]);
    expect((await call(app, 'GET', `/api/media/${media.id}/scenes`)).statusCode).toBe(404);
    expect((await call(app, 'GET', `/api/scenes?project=${p.id}`)).json()).toEqual([]);

    const restored = await call(app, 'POST', `/api/media/${media.id}/restore`, {});
    expect(restored.statusCode).toBe(200);
    expect(ids((await call(app, 'GET', `/api/media?project_id=${p.id}`)).json())).toEqual([media.id]);
    expect(ids((await call(app, 'GET', `/api/projects/${p.id}/library`)).json())).toEqual([media.id]);
    expect((await call(app, 'GET', `/api/media/${media.id}/scenes`)).statusCode).toBe(200);
  });

  it('refuses to trash media that an edit document uses and names the projects', async () => {
    const app = setup(); const p = await project(app, 'Boss trailer'); const other = await project(app, 'Other');
    const video = await upload(app, other.id, 'used.mp4', Buffer.from('used'));
    const music = await upload(app, other.id, 'theme.wav', Buffer.from('music'));
    expect((await batch(app, p.id, [
      { op: 'cut.add', args: { id: 'c1', media: video.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } },
      { op: 'audio.add_clip', args: { id: 'a1', track: 'music', media: music.id, seq_in: 0, seq_out: 60 } },
    ])).statusCode).toBe(200);
    for (const used of [video, music]) {
      const refused = await call(app, 'DELETE', `/api/media/${used.id}`);
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({ used: true, projects: ['Boss trailer'] });
    }
    expect(ids((await call(app, 'GET', `/api/media?project_id=${other.id}`)).json())).toEqual([video.id, music.id]);
  });

  it('lets a worker trash and restore only their own uploads', async () => {
    const app = setup(); const p = await project(app, 'A');
    const mate = await worker(app, [p.id]); const me = await worker(app, [p.id]);
    const theirs = await upload(app, p.id, 'theirs.mp4', Buffer.from('theirs'), mate);
    const mine = await upload(app, p.id, 'mine.mp4', Buffer.from('mine'), me);
    const directors = await upload(app, p.id, 'director.mp4', Buffer.from('director'), director);

    for (const other of [theirs, directors]) {
      expect((await call(app, 'DELETE', `/api/media/${other.id}`, undefined, me)).statusCode).toBe(403);
    }
    expect((await call(app, 'DELETE', `/api/media/${mine.id}`, undefined, me)).statusCode).toBe(200);
    expect(ids((await call(app, 'GET', `/api/media?project_id=${p.id}`, undefined, me)).json())).not.toContain(mine.id);

    expect((await call(app, 'DELETE', `/api/media/${theirs.id}`, undefined, mate)).statusCode).toBe(200);
    expect((await call(app, 'POST', `/api/media/${theirs.id}/restore`, {}, me)).statusCode).toBe(403);
    expect((await call(app, 'POST', `/api/media/${theirs.id}/restore`, {}, mate)).statusCode).toBe(200);
    expect((await call(app, 'POST', `/api/media/${mine.id}/restore`, {}, me)).statusCode).toBe(200);
    expect(ids((await call(app, 'GET', `/api/media?project_id=${p.id}`, undefined, me)).json())).toEqual(expect.arrayContaining([mine.id, theirs.id]));

    expect((await call(app, 'DELETE', `/api/media/${theirs.id}`, undefined, director)).statusCode).toBe(200);
    expect((await call(app, 'POST', `/api/media/${theirs.id}/restore`, {}, director)).statusCode).toBe(200);
  });
});
