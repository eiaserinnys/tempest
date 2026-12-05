import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { agent, call, director, project, setup, teardown, type App } from './helpers.js';

afterEach(teardown);
const webRoot = mkdtempSync(join(tmpdir(), 'tempest-web-'));
writeFileSync(join(webRoot, 'index.html'), '<!doctype html>');
afterAll(() => rmSync(webRoot, { recursive: true, force: true }));

async function invite(app: App, name: string, projectIds: string[]) {
  const response = await call(app, 'POST', '/api/invites', { name, project_ids: projectIds }, director);
  expect(response.statusCode).toBe(201); return response.json() as { id: string; url: string; expires_at: number };
}
async function enter(app: App, url: string) {
  const entered = await call(app, 'GET', new URL(url).pathname, undefined, {});
  expect(entered.statusCode).toBe(302);
  return { cookie: String(entered.headers['set-cookie']).split(';')[0] };
}

describe('invites', () => {
  it('invite-list: gives the director every invite with its link and refuses a worker and an agent', async () => {
    const app = setup(); const p = await project(app, 'A');
    const first = await invite(app, 'first', [p.id]); const second = await invite(app, 'second', [p.id]);
    const listed = await call(app, 'GET', '/api/invites', undefined, director);
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual([
      { id: first.id, name: 'first', project_ids: [p.id], expires_at: first.expires_at, url: first.url, ended: false },
      { id: second.id, name: 'second', project_ids: [p.id], expires_at: second.expires_at, url: second.url, ended: false },
    ]);
    expect((await call(app, 'GET', '/api/invites', undefined, await enter(app, first.url))).statusCode).toBe(403);
    expect((await call(app, 'GET', '/api/invites', undefined, agent)).statusCode).toBe(403);
  });

  it('invite-revoke: ends the link and its worker session at once', async () => {
    const app = setup({ webRoot }); const p = await project(app, 'A');
    const made = await invite(app, 'w', [p.id]); const worker = await enter(app, made.url);
    expect((await call(app, 'GET', '/api/me', undefined, worker)).statusCode).toBe(200);
    const revoked = await call(app, 'DELETE', `/api/invites/${made.id}`, undefined, director);
    expect(revoked.statusCode).toBe(200); expect(revoked.json()).toMatchObject({ id: made.id, ended: true });
    expect((await call(app, 'GET', '/api/invites', undefined, director)).json()).toEqual([expect.objectContaining({ id: made.id, ended: true })]);
    expect((await call(app, 'GET', new URL(made.url).pathname, undefined, {})).statusCode).toBe(410);
    expect((await call(app, 'GET', '/api/me', undefined, worker)).statusCode).toBe(401);
    expect((await call(app, 'GET', `/api/projects/${p.id}`, undefined, worker)).statusCode).toBe(401);
    expect((await call(app, 'DELETE', '/api/invites/missing', undefined, director)).statusCode).toBe(404);
  });
});
