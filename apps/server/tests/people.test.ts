import { afterEach, describe, expect, it } from 'vitest';
import { agent, call, director, project, setup, teardown } from './helpers.js';

afterEach(teardown);

describe('people', () => {
  it('people-list: names every invite by its uploader id, ended ones too, and shows it to a worker too', async () => {
    const app = setup(); const p = await project(app, 'A');
    const made = async (name: string) => (await call(app, 'POST', '/api/invites', { name, project_ids: [p.id] }, director)).json() as { id: string; url: string };
    const first = await made('가온'); const second = await made('나래');
    await call(app, 'DELETE', `/api/invites/${second.id}`, undefined, director);
    const expected = [{ by: `invite:${first.id}`, name: '가온' }, { by: `invite:${second.id}`, name: '나래' }];
    const listed = await call(app, 'GET', '/api/people', undefined, director);
    expect(listed.statusCode).toBe(200); expect(listed.json()).toEqual(expected);
    expect((await call(app, 'GET', '/api/people', undefined, agent)).json()).toEqual(expected);
    const entered = await call(app, 'GET', new URL(first.url).pathname, undefined, {});
    const worker = { cookie: String(entered.headers['set-cookie']).split(';')[0] };
    expect((await call(app, 'GET', '/api/people', undefined, worker)).json()).toEqual(expected);
  });
});
