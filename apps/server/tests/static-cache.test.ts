import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { agent, call, project, setup, teardown } from './helpers.js';

const script = `export const lines = ${JSON.stringify(Array.from({ length: 200 }, (_, index) => `line ${index}`))};\n`;
const html = `<!doctype html><title>app</title>${'<meta name="filler" content="filler">'.repeat(60)}`;
const font = Buffer.alloc(4096, 'f');
let webRoot = '';

beforeAll(() => {
  webRoot = mkdtempSync(join(tmpdir(), 'tempest-web-'));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), html);
  writeFileSync(join(webRoot, 'assets', 'index-Ab12Cd34.js'), script);
  writeFileSync(join(webRoot, 'assets', 'face-Ef56Gh78.woff2'), font);
});
afterAll(() => { rmSync(webRoot, { recursive: true, force: true }); });
afterEach(teardown);

const fetchStatic = (url: string) => setup({ webRoot }).inject({ method: 'GET', url, headers: { 'accept-encoding': 'gzip' } });

describe('static assets and compression', () => {
  it('keeps hashed assets forever and compresses them', async () => {
    const response = await fetchStatic('/assets/index-Ab12Cd34.js');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(response.rawPayload).toString()).toBe(script);
  });

  it.each(['/', '/index.html', '/projects/unknown', '/assets/missing-00000000.js'])('revalidates the app shell for %s', async (url) => {
    const response = await fetchStatic(url);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(gunzipSync(response.rawPayload).toString()).toBe(html);
  });

  it('sends woff2 as a font without compressing it again', async () => {
    const response = await fetchStatic('/assets/face-Ef56Gh78.woff2');
    expect(response.headers['content-type']).toBe('font/woff2');
    expect(response.headers['content-encoding']).toBeUndefined();
    expect(response.rawPayload.equals(font)).toBe(true);
  });

  it('compresses a large JSON API response', async () => {
    const app = setup({ webRoot });
    for (let index = 0; index < 20; index += 1) await call(app, 'POST', '/api/categories', { name: `category ${index} ${'x'.repeat(80)}` });
    const plain = await call(app, 'GET', '/api/categories');
    const packed = await call(app, 'GET', '/api/categories', undefined, { ...agent, 'accept-encoding': 'br' });
    expect(packed.headers['content-encoding']).toBe('br');
    expect(brotliDecompressSync(packed.rawPayload).toString()).toBe(plain.body);
  });

  it('streams events uncompressed and delivers the first one at once', async () => {
    const app = setup({ webRoot });
    const { id } = await project(app, 'stream');
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const response = await new Promise<IncomingMessage>((resolve, reject) => { get({ port, host: '127.0.0.1', path: `/api/projects/${id}/events`, headers: { ...agent, 'accept-encoding': 'br, gzip' } }, resolve).on('error', reject); });
    const first = await new Promise<string>((resolve) => { response.once('data', (chunk: Buffer) => resolve(chunk.toString())); });
    response.destroy();
    expect(response.headers['content-encoding']).toBeUndefined();
    expect(first).toContain('event: hello');
  }, 5_000);
});
