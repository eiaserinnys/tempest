import { createHmac } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';

const env = {
  NODE_ENV: 'test',
  TEMPEST_DB_FILE: ':memory:',
  BASE_URL: 'https://tempest.example',
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  ALLOWED_EMAILS: 'director@example.com,other@example.com',
  SESSION_SECRET: 'test-session-secret',
  TEMPEST_BEARER_TOKEN: 'agent-token',
  TEMPEST_WORKER_TOKEN: 'runner-token',
};

const webRoot = mkdtempSync(join(tmpdir(), 'tempest-web-'));
const indexHtml = '<!doctype html><title>tempest</title>';
writeFileSync(join(webRoot, 'index.html'), indexHtml);
const apps: ReturnType<typeof buildApp>[] = [];
function app() {
  const instance = buildApp(env, { webRoot });
  apps.push(instance);
  return instance;
}

function signedSession(payload: object) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', env.SESSION_SECRET).update(data).digest('base64url');
  return `tempest_session=${data}.${signature}`;
}

function cookieHeader(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value : [value ?? '']).map((item) => item.split(';')[0]).join('; ');
}

async function beginLogin(instance: ReturnType<typeof buildApp>) {
  const response = await instance.inject({ method: 'GET', url: '/auth/google' });
  expect(response.statusCode).toBe(302);
  const location = new URL(response.headers.location!);
  expect(location.origin).toBe('https://accounts.google.com');
  return { state: location.searchParams.get('state')!, cookie: cookieHeader(response.headers['set-cookie']) };
}

function googleResponses(email: string, emailVerified: boolean) {
  return vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'google-token' }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ email, email_verified: emailVerified }), { status: 200 }));
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((instance) => instance.close()));
  vi.unstubAllGlobals();
});

describe('Google login', () => {
  it('sets a secure director session for an allowed verified email', async () => {
    const instance = app();
    const fetchMock = googleResponses('director@example.com', true);
    vi.stubGlobal('fetch', fetchMock);
    const login = await beginLogin(instance);
    const response = await instance.inject({ method: 'GET', url: `/auth/google/callback?code=code&state=${login.state}`, headers: { cookie: login.cookie } });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('/');
    const cookies = String(response.headers['set-cookie']);
    expect(cookies).toMatch(/tempest_session=/);
    expect(cookies).toMatch(/HttpOnly/i);
    expect(cookies).toMatch(/Secure/i);
    expect(cookies).toMatch(/SameSite=Lax/i);
    expect(cookies).not.toMatch(/Domain=/i);
    const me = await instance.inject({ method: 'GET', url: '/api/me', headers: { cookie: cookieHeader(response.headers['set-cookie']) } });
    expect(me.json()).toEqual({ email: 'director@example.com', role: 'director' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['outside@example.com', true],
    ['director@example.com', false],
  ])('rejects an unallowed or unverified email', async (email, verified) => {
    const instance = app();
    vi.stubGlobal('fetch', googleResponses(email, verified));
    const login = await beginLogin(instance);
    const response = await instance.inject({ method: 'GET', url: `/auth/google/callback?code=code&state=${login.state}`, headers: { cookie: login.cookie } });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe('/auth/denied');
    expect(String(response.headers['set-cookie'] ?? '')).not.toMatch(/tempest_session=/);
    const denied = await instance.inject({ method: 'GET', url: '/auth/denied' });
    expect(denied.statusCode).toBe(200);
    expect(denied.headers['content-type']).toMatch(/^text\/html/);
    expect(denied.body).toBe(indexHtml);
  });

  it.each(['missing', 'different'])('rejects %s state before contacting Google', async (kind) => {
    const instance = app();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const login = await beginLogin(instance);
    const state = kind === 'missing' ? '' : '&state=wrong';
    const response = await instance.inject({ method: 'GET', url: `/auth/google/callback?code=code${state}`, headers: { cookie: login.cookie } });
    expect(response.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('session and role boundary', () => {
  it('accepts valid sessions and rejects missing, modified and expired sessions', async () => {
    const instance = app();
    const valid = signedSession({ email: 'director@example.com', role: 'director', exp: Math.floor(Date.now() / 1000) + 3600 });
    const expired = signedSession({ email: 'director@example.com', role: 'director', exp: Math.floor(Date.now() / 1000) - 1 });
    expect((await instance.inject({ method: 'GET', url: '/api/me' })).statusCode).toBe(401);
    const response = await instance.inject({ method: 'GET', url: '/api/me', headers: { cookie: valid } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ email: 'director@example.com', role: 'director' });
    const tampered = `${valid.slice(0, -1)}${valid.endsWith('A') ? 'B' : 'A'}`;
    expect((await instance.inject({ method: 'GET', url: '/api/me', headers: { cookie: tampered } })).statusCode).toBe(401);
    expect((await instance.inject({ method: 'GET', url: '/api/me', headers: { cookie: expired } })).statusCode).toBe(401);
  });

  it('accepts the agent Bearer token and rejects other values', async () => {
    const instance = app();
    const response = await instance.inject({ method: 'GET', url: '/api/me', headers: { authorization: 'Bearer agent-token', 'x-tempest-actor': 'agent:utonium' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actor: 'agent:utonium', role: 'agent' });
    expect((await instance.inject({ method: 'GET', url: '/api/me', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(401);
  });

  it('rejects worker sessions on director routes and confines job_runner to jobs', async () => {
    const instance = app();
    instance.get('/director-only', { config: { roles: ['director'] } }, async () => ({ ok: true }));
    instance.get('/api/jobs/probe', { config: { roles: ['director', 'agent'] } }, async () => ({ ok: true }));
    const worker = signedSession({ email: 'worker@example.com', role: 'worker', exp: Math.floor(Date.now() / 1000) + 3600 });
    expect((await instance.inject({ method: 'GET', url: '/director-only', headers: { cookie: worker } })).statusCode).toBe(401);
    expect((await instance.inject({ method: 'GET', url: '/api/jobs/probe', headers: { authorization: 'Bearer runner-token' } })).statusCode).toBe(200);
    expect((await instance.inject({ method: 'GET', url: '/api/me', headers: { authorization: 'Bearer runner-token' } })).statusCode).toBe(401);
  });

  it('answers an unknown or expired invite link with the web page and 410', async () => {
    const response = await app().inject({ method: 'GET', url: '/u/no-such-token' });
    expect(response.statusCode).toBe(410);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.body).toBe(indexHtml);
  });

  it('rejects a session from an invite that has ended while the session itself is still valid', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'tempest-invite-')), 'db.sqlite');
    const instance = buildApp({ ...env, TEMPEST_DB_FILE: file }, { webRoot }); apps.push(instance);
    const director = { cookie: signedSession({ email: 'director@example.com', role: 'director', exp: Math.floor(Date.now() / 1000) + 3600 }) };
    const agent = { authorization: 'Bearer agent-token', 'x-tempest-actor': 'agent:test' };
    const category = (await instance.inject({ method: 'POST', url: '/api/categories', payload: { name: 'A' }, headers: agent })).json();
    const project = (await instance.inject({ method: 'POST', url: '/api/projects', payload: { category_id: category.id, kind: 'longform', title: 'A' }, headers: agent })).json();
    const invite = (await instance.inject({ method: 'POST', url: '/api/invites', payload: { name: 'worker', project_ids: [project.id] }, headers: director })).json();
    const entered = await instance.inject({ method: 'GET', url: new URL(invite.url).pathname });
    const worker = { cookie: cookieHeader(entered.headers['set-cookie']) };
    expect((await instance.inject({ method: 'GET', url: '/api/me', headers: worker })).statusCode).toBe(200);
    const db = new DatabaseSync(file);
    db.prepare('UPDATE invites SET expires_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 1, invite.id); db.close();
    expect((await instance.inject({ method: 'GET', url: '/api/me', headers: worker })).statusCode).toBe(401);
  });

  it('refuses dev authentication in production', () => {
    expect(() => buildApp({ ...env, NODE_ENV: 'production', TEMPEST_AUTH: 'dev' })).toThrow();
  });
});

describe('dev authentication', () => {
  function devApp() {
    const instance = buildApp({ ...env, TEMPEST_AUTH: 'dev' }, { webRoot });
    apps.push(instance);
    return instance;
  }

  it('lets the worker token claim jobs', async () => {
    const response = await devApp().inject({ method: 'POST', url: '/api/jobs/claim', payload: { worker_id: 'w1', kinds: ['probe'] }, headers: { authorization: 'Bearer runner-token' } });
    expect(response.statusCode).toBe(204);
  });

  it('treats requests without a Bearer token as the director', async () => {
    const response = await devApp().inject({ method: 'GET', url: '/api/me' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actor: 'dev', role: 'director' });
  });

  it('rejects an unknown Bearer token', async () => {
    expect((await devApp().inject({ method: 'GET', url: '/api/me', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(401);
  });

  it('identifies the agent token with its actor', async () => {
    const response = await devApp().inject({ method: 'GET', url: '/api/me', headers: { authorization: 'Bearer agent-token', 'x-tempest-actor': 'agent:utonium' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ actor: 'agent:utonium', role: 'agent' });
  });
});
