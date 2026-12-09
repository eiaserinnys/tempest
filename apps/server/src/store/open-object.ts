import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import type { ObjectStore } from './types.js';

export async function openObject(store: ObjectStore, key: string): Promise<Readable> {
  const location = await store.readLocation(key);
  if (!/^https?:\/\//.test(location)) return createReadStream(location);
  const response = await fetch(location);
  if (!response.ok || !response.body) throw new Error(`object ${key} could not be read: ${response.status}`);
  return Readable.fromWeb(response.body as ReadableStream);
}
