import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect } from 'vitest';
import { buildApp } from '../src/app.js';

export type App = ReturnType<typeof buildApp>;
type Headers = Record<string, string>;
const roots: string[] = [];
const apps: App[] = [];
const envs = new Map<App, NodeJS.ProcessEnv>();
const session = (data: object) => { const payload = Buffer.from(JSON.stringify(data)).toString('base64url'); return `tempest_session=${payload}.${createHmac('sha256', 'session-secret').update(payload).digest('base64url')}`; };
export const director: Headers = { cookie: session({ email: 'director@example.com', role: 'director', exp: Math.floor(Date.now() / 1000) + 86400 * 90 }) };
export const agent: Headers = { authorization: 'Bearer agent-token', 'x-tempest-actor': 'agent:test' };
export const runner: Headers = { authorization: 'Bearer worker-token' };
export const clock = { now: Date.now() };

export function setup(options: { webRoot?: string; seed?: (dbFile: string) => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tempest-test-')); roots.push(root);
  const env = { NODE_ENV: 'test', BASE_URL: 'http://tempest.test', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_EMAILS: 'director@example.com', SESSION_SECRET: 'session-secret', TEMPEST_BEARER_TOKEN: 'agent-token', TEMPEST_WORKER_TOKEN: 'worker-token', TEMPEST_DB_FILE: join(root, 'db.sqlite'), TEMPEST_FS_ROOT: join(root, 'objects'), TEMPEST_PART_SIZE: '1048576' };
  options.seed?.(env.TEMPEST_DB_FILE);
  clock.now = Date.now();
  const app = buildApp(env, { now: () => clock.now, webRoot: options.webRoot }); apps.push(app); envs.set(app, env); return app;
}
export async function restart(app: App) {
  const env = envs.get(app)!; apps.splice(apps.indexOf(app), 1); await app.close();
  const next = buildApp(env, { now: () => clock.now }); apps.push(next); envs.set(next, env); return { app: next, dbFile: env.TEMPEST_DB_FILE! };
}
export const dbFileOf = (app: App) => envs.get(app)!.TEMPEST_DB_FILE!;

export type LegacyDoc = { project: string; kind: string; version: number; doc: object; batches?: { batch_id: string; inverse: object }[] };
export function legacySeed(docs: LegacyDoc[]) {
  return (dbFile: string) => {
    const db = new DatabaseSync(dbFile);
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
    const dir = new URL('../migrations/', import.meta.url);
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.sql') && file < '005').sort()) {
      db.exec(readFileSync(new URL(name, dir), 'utf8')); db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
    }
    db.prepare("INSERT INTO categories (id, name, created_by) VALUES ('cat', 'Legacy', 'seed')").run();
    for (const item of docs) {
      db.prepare("INSERT INTO projects (id, category_id, kind, title, status) VALUES (?, 'cat', ?, ?, 'open')").run(item.project, item.kind, item.project);
      db.prepare('INSERT INTO edit_docs (project_id, version, json) VALUES (?, ?, ?)').run(item.project, item.version, JSON.stringify(item.doc));
      for (const batch of item.batches ?? []) {
        db.prepare("INSERT INTO batches (project_id, batch_id, kind, version, ops, inverse, touched, by, at) VALUES (?, ?, 'apply', ?, '[]', ?, '[]', 'seed', '2026-01-01T00:00:00.000Z')").run(item.project, batch.batch_id, item.version, JSON.stringify({ doc: batch.inverse, scenes: {} }));
      }
    }
    db.close();
  };
}
export async function teardown() {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}
export function call(app: App, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Headers = agent) {
  return app.inject({ method, url, payload: payload as never, headers });
}
export async function project(app: App, title: string, kind = 'longform') {
  const category = (await call(app, 'POST', '/api/categories', { name: title })).json();
  const response = await call(app, 'POST', '/api/projects', { category_id: category.id, kind, title });
  expect(response.statusCode).toBe(201); return response.json();
}
export async function shorts50Project(app: App, title: string) {
  const name = '숏츠 50';
  const kinds = (await call(app, 'GET', '/api/project-kinds')).json() as { name: string }[];
  if (!kinds.some((kind) => kind.name === name)) {
    const added = await call(app, 'PUT', '/api/project-kinds', { kinds: [...kinds, { name, sequence: { w: 1080, h: 1920, fps: { num: 50, den: 1 }, out_fps: { num: 25, den: 1 } } }] });
    expect(added.statusCode).toBe(200);
  }
  return project(app, title, name);
}
const urlPath = (url: string) => new URL(url).pathname + new URL(url).search;
export async function upload(app: App, projectId: string, name: string, data: Buffer, headers = agent) {
  const started = await call(app, 'POST', '/api/media/upload_init', { project_id: projectId, name, size: data.length, part_size: 1048576 }, headers);
  expect(started.statusCode).toBe(201);
  for (const part of started.json().part_urls) await call(app, 'PUT', urlPath(part.url), data.subarray((part.part_number - 1) * 1048576, part.part_number * 1048576), { 'content-type': 'application/octet-stream' });
  const done = await call(app, 'POST', '/api/media/upload_complete', { upload_id: started.json().upload_id, etags: [], sha256: createHash('sha256').update(data).digest('hex') }, headers);
  expect(done.statusCode).toBe(200); return done.json();
}
export async function claim(app: App, kinds: string[], worker = 'w1') {
  const response = await call(app, 'POST', '/api/jobs/claim', { worker_id: worker, kinds }, runner);
  return response.statusCode === 204 ? null : response.json().job;
}
export async function complete(app: App, job: { id: string }, result: unknown, worker = 'w1') {
  return call(app, 'POST', `/api/jobs/${job.id}/complete`, { worker_id: worker, result }, runner);
}
export const probeResult = (m: string, duration = 10) => ({ duration, width: 1920, height: 1080, fps_num: 60, fps_den: 1, vfr: false, frames: duration * 60, codec: 'h264', has_audio: true, audio_codec: 'aac', sample_rate: 48000, pts_key: `pts/${m}.json` });
export const proxyResult = (m: string, frames = 600) => ({ key: `proxy/${m}.mp4`, width: 1280, height: 720, fps_num: 60, fps_den: 1, frames });
export async function batch(app: App, projectId: string, ops: unknown[], headers = agent, batchId = `b_${Math.random().toString(36).slice(2)}`) {
  return call(app, 'POST', `/api/projects/${projectId}/batch`, { base_version: 0, batch_id: batchId, ops }, headers);
}
export async function fail(app: App, job: { id: string }, error = 'boom', worker = 'w1') {
  return call(app, 'POST', `/api/jobs/${job.id}/fail`, { worker_id: worker, error }, runner);
}
export async function finish(app: App, mediaId: string, kind: string, result: unknown) {
  const job = await claim(app, [kind]); expect(job?.media_id).toBe(mediaId);
  const done = await complete(app, job, result); expect(done.statusCode).toBe(200); return job;
}
export const mediaOf = async (app: App, id: string) => (await call(app, 'GET', `/api/media/${id}`)).json();
