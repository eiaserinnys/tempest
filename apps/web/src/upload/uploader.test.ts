import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { Sha256 } from './sha256';
import { Uploader, type PutPart, type RecordStore, type UploadApi, type UploadRecord } from './uploader';

const PART = 4;
type Upload = { size: number; parts: Map<number, Uint8Array>; done: boolean };

function fakeServer() {
  const uploads = new Map<string, Upload>(); let next = 0;
  const urls = (id: string, upload: Upload) => Array.from({ length: Math.ceil(upload.size / PART) }, (_, i) => i + 1)
    .filter((n) => !upload.parts.has(n)).map((n) => ({ part_number: n, url: `put://${id}/${n}` }));
  const api: UploadApi = {
    async init({ size }) {
      const id = `u${++next}`; const upload = { size, parts: new Map(), done: false }; uploads.set(id, upload);
      return { upload_id: id, media_id: `m${next}`, part_size: PART, part_urls: urls(id, upload) };
    },
    async resume(id) {
      const upload = uploads.get(id);
      if (!upload) throw new ApiError(404, 'Not found');
      if (upload.done) throw new ApiError(409, 'Upload already completed');
      return { upload_id: id, part_size: PART, part_urls: urls(id, upload) };
    },
    async complete({ upload_id, sha256 }) {
      const upload = uploads.get(upload_id)!;
      const joined = Buffer.concat([...upload.parts.entries()].sort(([a], [b]) => a - b).map(([, bytes]) => bytes));
      if (urls(upload_id, upload).length) throw new ApiError(409, 'Incomplete upload');
      if (createHash('sha256').update(joined).digest('hex') !== sha256) throw new ApiError(409, 'Checksum or size mismatch');
      upload.done = true;
      return { id: upload_id, sha256 };
    },
  };
  const put = async (url: string, body: Blob) => {
    const [, id, n] = /^put:\/\/(\w+)\/(\d+)$/.exec(url)!;
    uploads.get(id)!.parts.set(Number(n), new Uint8Array(await body.arrayBuffer()));
    return `etag-${n}`;
  };
  return { api, put, uploads };
}

function memoryRecords(): RecordStore {
  const rows = new Map<string, UploadRecord>();
  return {
    async list() { return [...rows.values()].map((row) => structuredClone(row)); },
    async put(row) { rows.set(row.upload_id, structuredClone(row)); },
    async remove(id) { rows.delete(id); },
  };
}

const hash = async (blob: Blob) => new Sha256().update(new Uint8Array(await blob.arrayBuffer())).hex();
const partOf = (url: string) => Number(url.split('/').pop());

function uploader(server: ReturnType<typeof fakeServer>, records: RecordStore, putPart: PutPart) {
  return new Uploader({ api: server.api, records, putPart, hash, retryDelays: [] }, () => undefined);
}

describe('resumable upload', () => {
  it('after a closed tab, the same file sends only the parts the server is missing and completes with the whole-file sha256', async () => {
    const server = fakeServer(); const records = memoryRecords();
    const bytes = new Uint8Array(randomBytes(10)); const file = new File([bytes], 'take.mp4', { lastModified: 1000 });
    const first = uploader(server, records, (url, body) => partOf(url) === 3 ? Promise.reject(new Error('network')) : server.put(url, body));
    await first.add('p1', [file]);
    expect(first.items().map((item) => item.state)).toEqual(['failed']);

    const sent: number[] = [];
    const second = uploader(server, records, (url, body) => { sent.push(partOf(url)); return server.put(url, body); });
    await second.load('p1');
    expect(second.items().map((item) => [item.state, item.doneParts, item.partCount])).toEqual([['stalled', 2, 3]]);
    await second.add('p1', [new File([bytes], 'take.mp4', { lastModified: 1000 })]);

    expect(sent).toEqual([3]);
    expect(second.items().map((item) => item.state)).toEqual(['done']);
    expect(server.uploads.size).toBe(1);
    expect(await records.list()).toEqual([]);
  });

  it('a different file with the same name starts a new upload', async () => {
    const server = fakeServer(); const records = memoryRecords();
    const bytes = new Uint8Array(randomBytes(10));
    const first = uploader(server, records, (url, body) => partOf(url) === 3 ? Promise.reject(new Error('network')) : server.put(url, body));
    await first.add('p1', [new File([bytes], 'take.mp4', { lastModified: 1000 })]);

    const sent: number[] = [];
    const second = uploader(server, records, (url, body) => { sent.push(partOf(url)); return server.put(url, body); });
    await second.load('p1');
    await second.add('p1', [new File([bytes], 'take.mp4', { lastModified: 2000 })]);

    expect(sent.sort()).toEqual([1, 2, 3]);
    expect(server.uploads.size).toBe(2);
    expect(second.items().map((item) => item.state).sort()).toEqual(['done', 'stalled']);
  });
});
