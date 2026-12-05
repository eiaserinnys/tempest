import { afterEach, describe, expect, it } from 'vitest';
import { batch, call, director, project, setup, teardown, upload } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });

describe('used media of a project', () => {
  it('lists only the media used by cuts and audio clips, downloads them under their names and keeps out other workers', async () => {
    const app = setup(); const p = await project(app, 'A'); const other = await project(app, 'B');
    const bytes = Buffer.from('used-video-bytes');
    const video = await upload(app, p.id, '보스 돌진.mp4', bytes);
    const music = await upload(app, p.id, 'theme.wav', Buffer.from('music'));
    await upload(app, p.id, 'unused.mp4', Buffer.from('unused')); await upload(app, p.id, 'spare.mp4', Buffer.from('spare'));
    expect((await batch(app, p.id, [
      { op: 'cut.add', args: { id: 'c1', media: video.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } },
      { op: 'cut.add', args: { id: 'c2', media: video.id, src_in_t: t(1), src_out_t: t(2), seq_in: 60 } },
      { op: 'audio.add_clip', args: { id: 'a1', track: 'music', media: music.id, seq_in: 0, seq_out: 60 } },
    ])).statusCode).toBe(200);

    const listed = await call(app, 'GET', `/api/projects/${p.id}/used_media`);
    expect(listed.statusCode).toBe(200);
    expect(listed.json().map((m: { id: string; name: string; size: number }) => [m.id, m.name, m.size])).toEqual([
      [video.id, '보스 돌진.mp4', bytes.length], [music.id, 'theme.wav', 5],
    ]);

    const url = new URL(listed.json()[0].url);
    const got = await call(app, 'GET', url.pathname + url.search, undefined, {});
    expect(got.rawPayload).toEqual(bytes);
    expect(got.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('보스 돌진.mp4')}`);

    const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: [other.id] }, director)).json();
    const entered = await call(app, 'GET', new URL(invite.url).pathname, undefined, {});
    const worker = { cookie: String(entered.headers['set-cookie']).split(';')[0] };
    expect((await call(app, 'GET', `/api/projects/${p.id}/used_media`, undefined, worker)).statusCode).toBe(403);
  });
});
