import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { S3Store } from '../src/store/s3.js';

const roots: string[] = [];
const apps: ReturnType<typeof buildApp>[] = [];
const headers = { authorization: 'Bearer test-agent', 'x-tempest-actor': 'agent:test' };
function setup(options: object = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tempest-s3-test-')); roots.push(root);
  const env = {
    NODE_ENV: 'test', BASE_URL: 'http://example.invalid', GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret',
    ALLOWED_EMAILS: 'person@example.invalid', SESSION_SECRET: 'test-session', TEMPEST_BEARER_TOKEN: 'test-agent', TEMPEST_WORKER_TOKEN: 'test-worker',
    TEMPEST_DB_FILE: join(root, 'test.sqlite'), TEMPEST_STORE: 's3', R2_ENDPOINT: 'https://storage.example.invalid',
    R2_BUCKET: 'test-bucket', R2_ACCESS_KEY_ID: 'test-key', R2_SECRET_ACCESS_KEY: 'test-secret',
  };
  const app = buildApp(env, options); apps.push(app);
  return { app, env };
}
afterEach(() => { vi.useRealTimers(); });
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe('S3 storage contract', () => {
  it('signs PUT and multipart part URLs without checksum parameters', async () => {
    const { env } = setup(); const store = new S3Store(readConfig(env));
    const urls = [await store.putUrl('output.mp4'), (await store.urls({ key: 'source.mp4', uploadId: 'upload', partSize: 5, size: 5 }, [1]))[0].url];
    expect(urls.map((url) => [...new URL(url).searchParams.keys()].filter((key) => key.toLowerCase().startsWith('x-amz-checksum')))).toEqual([[], []]);
  });

  it('sets multipart content type from the source extension', async () => {
    const calls: { input: { ContentType?: string } }[] = [];
    const client = { send: async (command: { input: { ContentType?: string } }) => { calls.push(command); return { UploadId: 'upload' }; } };
    const { env } = setup(); const store = new S3Store(readConfig(env), client as never);
    const types = [['clip.MP4', 'video/mp4'], ['audio.wav', 'audio/wav'], ['image.png', 'image/png'], ['unknown', 'application/octet-stream']];
    for (const [key] of types) await store.init(key, 5, 5);
    expect(calls.map((call) => call.input.ContentType)).toEqual(types.map(([, type]) => type));
  });

  it('rejects an upload when the completed object size differs', async () => {
    const commands: string[] = [];
    const client = { send: async (command: { constructor: { name: string } }) => {
      commands.push(command.constructor.name);
      if (command.constructor.name === 'CreateMultipartUploadCommand') return { UploadId: 'upload' };
      if (command.constructor.name === 'ListPartsCommand') return { Parts: [{ PartNumber: 1, ETag: 'etag' }] };
      if (command.constructor.name === 'HeadObjectCommand') return { ContentLength: 2 };
      return {};
    } };
    const presign = async () => 'https://storage.example.invalid/signed';
    const { app } = setup({ s3Client: client, presign });
    const category = (await app.inject({ method: 'POST', url: '/api/categories', headers, payload: { name: 'test' } })).json();
    const project = (await app.inject({ method: 'POST', url: '/api/projects', headers, payload: { category_id: category.id, kind: 'longform', title: 'test' } })).json();
    const started = (await app.inject({ method: 'POST', url: '/api/media/upload_init', headers, payload: { project_id: project.id, name: 'clip.mp4', size: 3 } })).json();
    const result = await app.inject({ method: 'POST', url: '/api/media/upload_complete', headers, payload: { upload_id: started.upload_id, etags: [], sha256: 'a'.repeat(64) } });
    expect(result.statusCode).toBe(409); expect(result.json()).toEqual({ error: 'Checksum or size mismatch' });
    expect(commands).toContain('HeadObjectCommand');
  });

  it('reuses a signed GET URL for a short time, per key, expiry and download name', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(0);
    let signed = 0;
    const presign = async () => `https://storage.example.invalid/${++signed}`;
    const { env } = setup(); const store = new S3Store(readConfig(env), undefined, presign);
    const first = await store.getUrl('a.jpg');
    expect(await store.getUrl('a.jpg')).toBe(first);
    const others = [await store.getUrl('b.jpg'), await store.getUrl('a.jpg', 7200), await store.getUrl('a.jpg', 3600, 'a.jpg')];
    expect(new Set([first, ...others]).size).toBe(4);
    const brief = await store.getUrl('brief.jpg', 60);
    vi.setSystemTime(11_000);
    expect(await store.getUrl('brief.jpg', 60)).not.toBe(brief);
    vi.setSystemTime(10 * 60_000 - 1);
    expect(await store.getUrl('a.jpg')).toBe(first);
    vi.setSystemTime(10 * 60_000);
    const renewed = await store.getUrl('a.jpg');
    expect(renewed).not.toBe(first);
    for (let index = 0; index < 5000; index++) await store.getUrl(`fill/${index}`);
    expect(await store.getUrl('a.jpg')).not.toBe(renewed);
  });

  it('returns a signed render download URL with the Unicode file name', async () => {
    const { app, env } = setup();
    const db = new DatabaseSync(env.TEMPEST_DB_FILE);
    const key = 'render/project/완성본__v2.mp4';
    db.prepare('INSERT INTO categories (id, name, created_by) VALUES (?, ?, ?)').run('category', 'test', 'agent:test');
    db.prepare('INSERT INTO projects (id, category_id, kind, title, status) VALUES (?, ?, ?, ?, ?)').run('project', 'category', 'longform', 'test', 'open');
    db.prepare('INSERT INTO jobs (id, kind, priority, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('job', 'render', 0, 'done', 1, 1);
    db.prepare('INSERT INTO renders (job_id, project_id, output, version, key, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('job', 'project', '완성본', 2, key, JSON.stringify({ key }), 1);
    db.close();
    const result = await app.inject({ method: 'GET', url: '/api/renders/job', headers });
    expect(result.statusCode).toBe(200);
    const url = new URL(result.json().url);
    expect(url.searchParams.get('response-content-disposition')).toBe("attachment; filename*=UTF-8''%EC%99%84%EC%84%B1%EB%B3%B8__v2.mp4");
    expect(url.searchParams.has('X-Amz-Signature')).toBe(true);
  });
});
