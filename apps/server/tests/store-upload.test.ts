import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { FsStore } from '../src/store/fs.js';

const roots: string[] = [];
const apps: ReturnType<typeof buildApp>[] = [];
const payload = Buffer.from(JSON.stringify({ email: 'director@example.com', role: 'director', exp: Math.floor(Date.now() / 1000) + 86400 * 90 })).toString('base64url');
const director = { cookie: `tempest_session=${payload}.${createHmac('sha256', 'session-secret').update(payload).digest('base64url')}` };
const agent = { authorization: 'Bearer agent-token', 'x-tempest-actor': 'agent:test' };
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
function setup(extra: Record<string, string> = {}, options: object = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tempest-test-')); roots.push(root);
  const env = { NODE_ENV: 'test', BASE_URL: 'http://tempest.test', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_EMAILS: 'director@example.com', SESSION_SECRET: 'session-secret', TEMPEST_BEARER_TOKEN: 'agent-token', TEMPEST_WORKER_TOKEN: 'worker-token', TEMPEST_DB_FILE: join(root, 'db.sqlite'), TEMPEST_FS_ROOT: join(root, 'objects'), TEMPEST_PART_SIZE: '1048576', ...extra };
  const app = buildApp(env, options); apps.push(app); return { app, env, root };
}
async function call(app: ReturnType<typeof buildApp>, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: unknown, headers: Record<string, string> = agent) {
  return app.inject({ method, url, payload: payload as never, headers });
}
async function project(app: ReturnType<typeof buildApp>, title: string) {
  const category = (await call(app, 'POST', '/api/categories', { name: title })).json();
  const response = await call(app, 'POST', '/api/projects', { category_id: category.id, kind: 'longform', title });
  expect(response.statusCode).toBe(201); return response.json();
}
async function init(app: ReturnType<typeof buildApp>, projectId: string, name: string, size: number, headers = agent) {
  const response = await call(app, 'POST', '/api/media/upload_init', { project_id: projectId, name, size, part_size: 1048576 }, headers);
  expect(response.statusCode).toBe(201); return response.json();
}
const urlPath = (url: string) => new URL(url).pathname + new URL(url).search;
async function upload(app: ReturnType<typeof buildApp>, projectId: string, data: Buffer, headers = agent) {
  const started = await init(app, projectId, '영상.mp4', data.length, headers);
  for (const part of started.part_urls) {
    const bytes = data.subarray((part.part_number - 1) * 1048576, part.part_number * 1048576);
    expect((await call(app, 'PUT', urlPath(part.url), bytes, { 'content-type': 'application/octet-stream' })).statusCode).toBe(200);
  }
  const done = await call(app, 'POST', '/api/media/upload_complete', { upload_id: started.upload_id, etags: [], sha256: digest(data) }, headers);
  expect(done.statusCode).toBe(200); return done.json();
}
afterEach(async () => { vi.useRealTimers(); await Promise.all(apps.splice(0).map((app) => app.close())); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe('storage and upload HTTP contract', () => {
  it('serves fs objects with their media types for full and range requests', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tempest-fs-')); roots.push(root);
    const app = Fastify(); const store = new FsStore(root, 'http://tempest.test', 'secret');
    store.register(app);
    try {
      const types = [
        ['mp4', 'video/mp4'], ['m4v', 'video/mp4'], ['mov', 'video/quicktime'], ['webm', 'video/webm'],
        ['m4a', 'audio/mp4'], ['aac', 'audio/aac'], ['mp3', 'audio/mpeg'], ['wav', 'audio/wav'],
        ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'], ['json', 'application/json'],
        ['', 'application/octet-stream'],
      ];
      for (const [extension, type] of types) {
        const key = extension ? `sample.${extension}` : 'sample';
        writeFileSync(join(root, key), 'abcdef');
        const url = urlPath(await store.getUrl(key));
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode).toBe(200); expect(response.headers['content-type']).toBe(type);
        if (extension === 'mp4') {
          const range = await app.inject({ method: 'GET', url, headers: { range: 'bytes=1-3' } });
          expect(range.statusCode).toBe(206); expect(range.headers['content-type']).toBe(type);
          expect(range.headers['accept-ranges']).toBe('bytes'); expect(range.body).toBe('bcd');
        }
      }
    } finally { await app.close(); }
  });
  it('resumes only missing fs parts and returns the original bytes', async () => {
    const { app } = setup(); const p = await project(app, 'A'); const data = Buffer.alloc(3 * 1048576, 42);
    const started = await init(app, p.id, '영상.mp4', data.length);
    expect(started.part_urls).toHaveLength(3);
    for (const part of started.part_urls.slice(0, 2)) expect((await call(app, 'PUT', urlPath(part.url), data.subarray((part.part_number - 1) * 1048576, part.part_number * 1048576), { 'content-type': part.part_number === 1 ? 'application/json' : 'application/octet-stream' })).statusCode).toBe(200);
    const resumed = (await call(app, 'POST', '/api/media/upload_resume', { upload_id: started.upload_id })).json();
    expect(resumed.part_urls.map((p: { part_number: number }) => p.part_number)).toEqual([3]);
    await call(app, 'PUT', urlPath(resumed.part_urls[0].url), data.subarray(2 * 1048576), { 'content-type': 'application/octet-stream' });
    const wrong = await call(app, 'POST', '/api/media/upload_complete', { upload_id: started.upload_id, etags: [], sha256: '0'.repeat(64) });
    expect(wrong.statusCode).toBe(409);
    const done = await call(app, 'POST', '/api/media/upload_complete', { upload_id: started.upload_id, etags: [], sha256: digest(data) });
    expect(done.statusCode).toBe(200); expect(done.json()).toMatchObject({ status: 'transcoding', sha256: digest(data) });
    const get = (await call(app, 'GET', `/api/media/${done.json().id}`)).json();
    const blob = await call(app, 'GET', urlPath(get.url), undefined, {});
    expect(digest(blob.rawPayload)).toBe(digest(data));
  });
  it('uses S3 multipart creation, list, presign and completion', async () => {
    const calls: { name: string; input: any }[] = [];
    const client = { send: async (command: any) => { calls.push({ name: command.constructor.name, input: command.input }); if (command.constructor.name === 'CreateMultipartUploadCommand') return { UploadId: 's3-id' }; if (command.constructor.name === 'ListPartsCommand') return { Parts: [{ PartNumber: 1, ETag: 'e1' }, { PartNumber: 2, ETag: 'e2' }] }; if (command.constructor.name === 'HeadObjectCommand') return { ContentLength: 3 * 1048576 }; return {}; } };
    const presign = async (_client: unknown, command: any) => { calls.push({ name: command.constructor.name, input: command.input }); return `https://s3.test/${command.input.PartNumber ?? 'get'}`; };
    const { app } = setup({ TEMPEST_STORE: 's3', R2_ENDPOINT: 'https://s3.test', R2_BUCKET: 'bucket', R2_ACCESS_KEY_ID: 'key', R2_SECRET_ACCESS_KEY: 'secret' }, { s3Client: client, presign });
    const p = await project(app, 'A'); const started = await init(app, p.id, 'a.mp4', 3 * 1048576);
    expect(calls.filter((c) => c.name === 'CreateMultipartUploadCommand')).toHaveLength(1);
    expect(calls.filter((c) => c.name === 'UploadPartCommand').map((c) => c.input.PartNumber)).toEqual([1, 2, 3]);
    const resumed = (await call(app, 'POST', '/api/media/upload_resume', { upload_id: started.upload_id })).json();
    expect(resumed.part_urls.map((p: { part_number: number }) => p.part_number)).toEqual([3]);
    const done = await call(app, 'POST', '/api/media/upload_complete', { upload_id: started.upload_id, sha256: 'a'.repeat(64), etags: [{ part_number: 1, etag: 'e1' }, { part_number: 2, etag: 'e2' }, { part_number: 3, etag: 'e3' }] });
    expect(done.statusCode).toBe(200); expect(calls.find((c) => c.name === 'CompleteMultipartUploadCommand')?.input.MultipartUpload.Parts).toHaveLength(3);
  });
  it('moves metadata while preserving the object key and bytes', async () => {
    const { app } = setup(); const a = await project(app, 'A'); const b = await project(app, 'B'); const data = Buffer.from('moving');
    const media = await upload(app, a.id, data);
    const moved = await call(app, 'POST', `/api/media/${media.id}/move`, { project_id: b.id }, agent);
    expect(moved.statusCode).toBe(200); expect(moved.json()).toMatchObject({ project_id: b.id, storage_key: media.storage_key });
    const get = (await call(app, 'GET', `/api/media/${media.id}`)).json(); expect((await call(app, 'GET', urlPath(get.url), undefined, {})).rawPayload).toEqual(data);
  });
  it('restricts workers to their uploads and invited projects', async () => {
    const { app } = setup(); const a = await project(app, 'A'); const b = await project(app, 'B');
    const otherA = await upload(app, a.id, Buffer.from('a')); const otherB = await upload(app, b.id, Buffer.from('b'));
    const invite = await call(app, 'POST', '/api/invites', { name: 'worker', project_ids: [a.id] }, director);
    const entered = await call(app, 'GET', urlPath(invite.json().url), undefined, {}); const cookie = String(entered.headers['set-cookie']).split(';')[0]; const worker = { cookie };
    const own = await upload(app, a.id, Buffer.from('own'), worker);
    const list = (await call(app, 'GET', `/api/media?project_id=${a.id}`, undefined, worker)).json();
    expect(list.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining([own.id, otherA.id]));
    expect((await call(app, 'GET', `/api/media?project_id=${b.id}`, undefined, worker)).json()).toEqual([]);
    expect((await call(app, 'GET', `/api/media/${otherA.id}`, undefined, worker)).statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/media/${own.id}`, undefined, worker)).statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/media/${otherB.id}`, undefined, worker)).statusCode).toBe(404);
    expect((await call(app, 'POST', `/api/media/${otherB.id}/url`, {}, worker)).statusCode).toBe(404);
    expect((await call(app, 'POST', '/api/projects', { category_id: a.category_id, kind: 'longform', title: 'no' }, worker)).statusCode).toBe(403);
    expect((await call(app, 'POST', '/api/media/upload_init', { project_id: b.id, name: 'no', size: 1 }, worker)).statusCode).toBe(403);
    expect((await call(app, 'POST', `/api/media/${own.id}/move`, { project_id: b.id }, director)).statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/media/${own.id}`, undefined, worker)).statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/media?project_id=${b.id}`, undefined, worker)).json().map((m: { id: string }) => m.id)).toEqual([own.id]);
    expect((await call(app, 'GET', '/api/me', undefined, worker)).json()).toMatchObject({ role: 'worker' });
    expect((await call(app, 'GET', '/u/nonexistent', undefined, {})).statusCode).toBe(410);
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 31 * 86400 * 1000);
    expect((await call(app, 'GET', urlPath(invite.json().url), undefined, {})).statusCode).toBe(410);
    expect((await call(app, 'GET', '/api/me', undefined, worker)).statusCode).toBe(401); vi.useRealTimers();
  });
  it('rejects modified and expired blob signatures', async () => {
    const { app } = setup(); const p = await project(app, 'A'); const media = await upload(app, p.id, Buffer.from('secret'));
    const url = new URL((await call(app, 'GET', `/api/media/${media.id}`)).json().url);
    url.searchParams.set('token', 'modified'); expect((await call(app, 'GET', urlPath(url.toString()), undefined, {})).statusCode).toBe(403);
    const expired = (await call(app, 'GET', `/api/media/${media.id}`)).json().url;
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 3601 * 1000);
    const rejected = await call(app, 'GET', urlPath(expired), undefined, {});
    expect(rejected.statusCode).toBe(403); expect(rejected.body).not.toContain('secret'); vi.useRealTimers();
  });
  it('retains projects and applies migrations only once on restart', async () => {
    const { app, env } = setup(); const p = await project(app, 'persistent');
    expect((await call(app, 'PATCH', `/api/categories/${p.category_id}`, { name: 'renamed category' })).statusCode).toBe(200);
    expect((await call(app, 'PATCH', `/api/projects/${p.id}`, { title: 'renamed project', status: 'closed' })).json()).toMatchObject({ title: 'renamed project', status: 'closed' });
    await app.close(); apps.splice(apps.indexOf(app), 1);
    const next = buildApp(env); apps.push(next); const list = await call(next, 'GET', '/api/projects');
    expect(list.json()).toContainEqual(expect.objectContaining({ id: p.id, title: 'renamed project', status: 'closed' }));
    expect((await call(next, 'GET', '/api/categories')).json()).toContainEqual(expect.objectContaining({ id: p.category_id, name: 'renamed category' }));
    const db = new DatabaseSync(env.TEMPEST_DB_FILE); expect(db.prepare('SELECT name FROM schema_migrations').all()).toHaveLength(readdirSync(new URL('../migrations/', import.meta.url)).length); db.close();
  });
  it('serves the SPA and leaves unknown API routes as JSON 404', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tempest-web-')); roots.push(root); mkdirSync(root, { recursive: true }); writeFileSync(join(root, 'index.html'), '<h1>tempest</h1>');
    const { app } = setup({}, { webRoot: root });
    for (const path of ['/', '/library']) { const response = await call(app, 'GET', path, undefined, {}); expect(response.statusCode).toBe(200); expect(response.body).toContain('<h1>tempest</h1>'); }
    const missing = await call(app, 'GET', '/api/nope', undefined, {}); expect(missing.statusCode).toBe(404); expect(missing.headers['content-type']).toContain('application/json');
  });
});
