import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { open, rename } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { ObjectStore, Part, Upload } from './types.js';
import { attachment, contentType } from './content-type.js';

export class FsStore implements ObjectStore {
  constructor(private root: string, private baseUrl: string, private secret: string) {}
  private path(key: string) {
    const root = resolve(this.root); const path = resolve(root, key);
    if (!path.startsWith(root + sep)) throw new Error('Invalid object key');
    return path;
  }
  private token(method: string, key: string, expires: string, name?: string) {
    return createHmac('sha256', this.secret).update(`${method}\n${key}\n${expires}${name ? `\n${name}` : ''}`).digest('base64url');
  }
  private signed(method: string, key: string, ttl = 3600, name?: string) {
    const expires = String(Math.floor(Date.now() / 1000) + ttl);
    const url = new URL('/blob/object', this.baseUrl);
    url.search = new URLSearchParams({ key, expires, token: this.token(method, key, expires, name), ...(name ? { name } : {}) }).toString();
    return url.toString();
  }
  async init(key: string, partSize: number, size: number): Promise<Upload> { return { key, partSize, size, uploadId: randomUUID() }; }
  async urls(upload: Upload, numbers: number[]) { return numbers.map((part_number) => ({ part_number, url: this.signed('PUT', `.parts/${upload.uploadId}/${part_number}`) })); }
  async list(upload: Upload): Promise<Part[]> {
    const dir = this.path(`.parts/${upload.uploadId}`);
    return existsSync(dir) ? readdirSync(dir).filter((part) => /^\d+$/.test(part)).map((part) => ({ part_number: Number(part), etag: part })) : [];
  }
  async complete(upload: Upload, parts: Part[], sha256: string) {
    if (parts.some((part) => !existsSync(this.path(`.parts/${upload.uploadId}/${part.part_number}`)))) return false;
    const path = this.path(upload.key); const temp = `${path}.${upload.uploadId}.tmp`;
    mkdirSync(dirname(path), { recursive: true });
    const output = await open(temp, 'w'); const hash = createHash('sha256'); let size = 0;
    try {
      for (const part of parts) {
        for await (const chunk of createReadStream(this.path(`.parts/${upload.uploadId}/${part.part_number}`))) {
          const bytes = chunk as Buffer; hash.update(bytes); size += bytes.length; await output.writeFile(bytes);
        }
      }
    } finally { await output.close(); }
    if (hash.digest('hex') !== sha256 || size !== upload.size) { rmSync(temp, { force: true }); return false; }
    await rename(temp, path); rmSync(this.path(`.parts/${upload.uploadId}`), { recursive: true, force: true }); return true;
  }
  async abort(upload: Upload) { rmSync(this.path(`.parts/${upload.uploadId}`), { recursive: true, force: true }); }
  async getUrl(key: string, expiresSec = 3600, downloadName?: string) { return this.signed('GET', key, expiresSec, downloadName); }
  async putUrl(key: string) { this.path(key); return this.signed('PUT', key); }
  async readLocation(key: string) { return this.path(key); }
  register(app: FastifyInstance) {
    app.register(async (blob) => {
      blob.removeAllContentTypeParsers();
      blob.addContentTypeParser('*', (_request, payload, done) => done(null, payload));
      blob.route<{ Querystring: { key?: string; expires?: string; token?: string; name?: string } }>({
        method: ['PUT', 'GET'], url: '/blob/object', handler: async (request, reply) => {
          const { key, expires, token, name } = request.query;
          if (!key || !expires || !token || Number(expires) <= Math.floor(Date.now() / 1000)) return reply.code(403).send({ error: 'Invalid signature' });
          const a = Buffer.from(token); const b = Buffer.from(this.token(request.method, key, expires, name));
          if (a.length !== b.length || !timingSafeEqual(a, b)) return reply.code(403).send({ error: 'Invalid signature' });
          const path = this.path(key);
          if (request.method === 'PUT') {
            mkdirSync(dirname(path), { recursive: true });
            const temp = `${path}.${randomUUID()}.tmp`;
            try { await pipeline(request.body as Readable, createWriteStream(temp)); await rename(temp, path); }
            catch (error) { rmSync(temp, { force: true }); throw error; }
            const etag = createHash('sha256').update(key).digest('hex');
            return reply.header('etag', etag).send({ etag });
          }
          if (!existsSync(path)) return reply.code(404).send({ error: 'Not found' });
          const size = statSync(path).size; const range = request.headers.range;
          const type = contentType(key);
          if (name) reply.header('content-disposition', attachment(name));
          if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range);
            if (!match || (!match[1] && !match[2])) return reply.code(416).header('content-range', `bytes */${size}`).send();
            const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
            const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
            if (start > end || start >= size) return reply.code(416).header('content-range', `bytes */${size}`).send();
            return reply.code(206).headers({ 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1, 'accept-ranges': 'bytes', 'content-type': type }).send(createReadStream(path, { start, end }));
          }
          return reply.headers({ 'content-length': size, 'accept-ranges': 'bytes', 'content-type': type }).send(createReadStream(path));
        },
      });
    });
  }
}
