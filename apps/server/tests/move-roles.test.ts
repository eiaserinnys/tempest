import { afterEach, describe, expect, it } from 'vitest';
import { call, director, project, setup, teardown, upload } from './helpers.js';

afterEach(teardown);

describe('moving media between projects', () => {
  it('refuses a worker session and lets a director session move its own and teammates files', async () => {
    const app = setup(); const a = await project(app, 'A'); const b = await project(app, 'B');
    const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: [a.id, b.id] }, director)).json();
    const entered = await call(app, 'GET', new URL(invite.url).pathname, undefined, {});
    const worker = { cookie: String(entered.headers['set-cookie']).split(';')[0] };
    const own = await upload(app, a.id, 'own.mp4', Buffer.from('own'), worker);
    const mine = await upload(app, a.id, 'mine.mp4', Buffer.from('mine'), director);

    expect((await call(app, 'POST', `/api/media/${own.id}/move`, { project_id: b.id }, worker)).statusCode).toBe(403);
    expect((await call(app, 'GET', `/api/media/${own.id}`, undefined, worker)).json().project_id).toBe(a.id);
    for (const media of [own, mine]) {
      const moved = await call(app, 'POST', `/api/media/${media.id}/move`, { project_id: b.id }, director);
      expect(moved.statusCode).toBe(200);
      expect(moved.json().project_id).toBe(b.id);
    }
  });
});
