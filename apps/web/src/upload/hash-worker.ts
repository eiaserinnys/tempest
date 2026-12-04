import { Sha256 } from './sha256';

const SLICE = 8 * 1024 * 1024;

self.onmessage = async (event: MessageEvent<Blob>) => {
  const file = event.data; const hash = new Sha256();
  for (let offset = 0; offset < file.size; offset += SLICE) hash.update(new Uint8Array(await file.slice(offset, offset + SLICE).arrayBuffer()));
  self.postMessage(hash.hex());
};
