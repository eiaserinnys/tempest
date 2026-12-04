import { ApiError, type PartEtag, type PartUrl, type StartedUpload, type UploadSession } from '../api';

export type UploadRecord = {
  upload_id: string;
  media_id: string;
  project_id: string;
  name: string;
  size: number;
  last_modified: number;
  part_size: number;
  part_count: number;
  done: PartEtag[];
};
export type RecordStore = {
  list(): Promise<UploadRecord[]>;
  put(record: UploadRecord): Promise<void>;
  remove(uploadId: string): Promise<void>;
};
export type UploadApi = {
  init(body: { project_id: string; name: string; size: number }): Promise<StartedUpload>;
  resume(uploadId: string): Promise<UploadSession>;
  complete(body: { upload_id: string; etags: PartEtag[]; sha256: string }): Promise<unknown>;
};
export type PutPart = (url: string, body: Blob, onProgress: (loaded: number) => void, signal: AbortSignal) => Promise<string>;
export type Hasher = (file: Blob, signal: AbortSignal) => Promise<string>;
export type UploaderDeps = {
  api: UploadApi;
  records: RecordStore;
  putPart: PutPart;
  hash: Hasher;
  partConcurrency?: number;
  fileConcurrency?: number;
  retryDelays?: number[];
};

export type UploadState = 'queued' | 'uploading' | 'verifying' | 'paused' | 'failed' | 'done' | 'stalled';
export type UploadError = 'network' | 'mismatch' | 'server';
export type UploadView = {
  key: string;
  projectId: string;
  mediaId: string | null;
  name: string;
  size: number;
  state: UploadState;
  error: UploadError | null;
  partCount: number;
  doneParts: number;
  skippedParts: number;
  sentBytes: number;
  skippedBytes: number;
  bytesPerSecond: number;
};

type Item = Omit<UploadView, 'sentBytes' | 'bytesPerSecond' | 'mediaId'> & {
  file: File | null;
  record: UploadRecord | null;
  completedBytes: number;
  inflight: Map<number, number>;
  controller: AbortController | null;
  hash: Promise<string> | null;
  hashController: AbortController | null;
  samples: [number, number][];
};

class Limiter {
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(private size: number) {}
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active < this.size) this.active++;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try { return await task(); } finally {
      const next = this.waiting.shift();
      if (next) next(); else this.active--;
    }
  }
}

const ACTIVE: UploadState[] = ['queued', 'uploading', 'verifying'];
const SPEED_WINDOW_MS = 5000;

function partBytes(size: number, partSize: number, partNumber: number) {
  return Math.min(partSize, size - (partNumber - 1) * partSize);
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

function classify(error: unknown): UploadError {
  if (!(error instanceof ApiError)) return 'network';
  return error.status === 409 && /mismatch/i.test(error.message) ? 'mismatch' : 'server';
}

export class Uploader {
  private list: Item[] = [];
  private parts: Limiter;
  private files: Limiter;
  private delays: number[];
  private serial = 0;

  constructor(private deps: UploaderDeps, private onChange: () => void) {
    this.parts = new Limiter(deps.partConcurrency ?? 4);
    this.files = new Limiter(deps.fileConcurrency ?? 2);
    this.delays = deps.retryDelays ?? [500, 2000];
  }

  items(): UploadView[] {
    const now = Date.now();
    return this.list.map((item) => {
      const sentBytes = item.completedBytes + [...item.inflight.values()].reduce((sum, n) => sum + n, 0);
      const recent = item.samples.filter(([at]) => now - at <= SPEED_WINDOW_MS);
      const span = recent.length > 1 ? recent[recent.length - 1][0] - recent[0][0] : 0;
      const bytesPerSecond = item.state === 'uploading' && span >= 500 ? (recent[recent.length - 1][1] - recent[0][1]) / (span / 1000) : 0;
      return {
        key: item.key, projectId: item.projectId, mediaId: item.record?.media_id ?? null, name: item.name, size: item.size, state: item.state, error: item.error,
        partCount: item.partCount, doneParts: item.doneParts, skippedParts: item.skippedParts, skippedBytes: item.skippedBytes,
        sentBytes, bytesPerSecond,
      };
    });
  }

  async load(projectId: string) {
    const known = new Set(this.list.map((item) => item.record?.upload_id));
    for (const record of await this.deps.records.list()) {
      if (record.project_id !== projectId || known.has(record.upload_id)) continue;
      const item = this.create(projectId, record.name, record.size, null, record);
      item.state = 'stalled';
      item.partCount = record.part_count;
      item.doneParts = record.done.length;
      item.completedBytes = record.done.reduce((sum, part) => sum + partBytes(record.size, record.part_size, part.part_number), 0);
      this.list.push(item);
    }
    this.onChange();
  }

  async add(projectId: string, files: File[]) {
    const records = await this.deps.records.list();
    const runs: Promise<void>[] = [];
    for (const file of files) {
      const record = records.find((r) => r.project_id === projectId && r.name === file.name && r.size === file.size && r.last_modified === file.lastModified);
      const existing = record && this.list.find((item) => item.record?.upload_id === record.upload_id);
      if (existing && ACTIVE.includes(existing.state)) continue;
      if (existing) {
        existing.file = file;
        runs.push(this.run(existing));
        continue;
      }
      const item = this.create(projectId, file.name, file.size, file, record ?? null);
      this.list.push(item);
      runs.push(this.run(item));
    }
    await Promise.all(runs);
  }

  pause(key: string) {
    const item = this.find(key);
    if (!item || (item.state !== 'queued' && item.state !== 'uploading')) return;
    item.state = 'paused';
    item.controller?.abort();
    this.onChange();
  }

  retry(key: string) {
    const item = this.find(key);
    if (!item?.file || (item.state !== 'paused' && item.state !== 'failed')) return;
    if (item.error === 'mismatch' && item.record) {
      void this.deps.records.remove(item.record.upload_id);
      item.record = null;
      item.hash = null;
    }
    void this.run(item);
  }

  async remove(key: string) {
    const item = this.find(key);
    if (!item) return;
    item.controller?.abort();
    item.hashController?.abort();
    this.list = this.list.filter((other) => other !== item);
    this.onChange();
    if (item.record && item.state !== 'done') await this.deps.records.remove(item.record.upload_id);
  }

  private create(projectId: string, name: string, size: number, file: File | null, record: UploadRecord | null): Item {
    return {
      key: `u${++this.serial}`, projectId, name, size, file, record, state: 'queued', error: null,
      partCount: record?.part_count ?? 0, doneParts: 0, skippedParts: 0, skippedBytes: 0, completedBytes: 0,
      inflight: new Map(), controller: null, hash: null, hashController: null, samples: [],
    };
  }

  private find(key: string) {
    return this.list.find((item) => item.key === key);
  }

  private progress(item: Item) {
    const now = Date.now();
    const sent = item.completedBytes + [...item.inflight.values()].reduce((sum, n) => sum + n, 0);
    item.samples = [...item.samples.filter(([at]) => now - at <= SPEED_WINDOW_MS), [now, sent - item.skippedBytes]];
    this.onChange();
  }

  private async run(item: Item) {
    const controller = new AbortController();
    item.controller = controller;
    item.state = 'queued';
    item.error = null;
    this.onChange();
    try {
      await this.files.run(() => this.transfer(item, controller.signal));
    } catch (error) {
      item.inflight.clear();
      if (controller.signal.aborted) return;
      item.state = 'failed';
      item.error = classify(error);
      this.onChange();
    }
  }

  private async transfer(item: Item, signal: AbortSignal) {
    signal.throwIfAborted();
    const file = item.file!;
    item.state = 'uploading';
    item.samples = [];
    this.onChange();
    if (!item.hash) {
      item.hashController = new AbortController();
      item.hash = this.deps.hash(file, item.hashController.signal);
      item.hash.catch(() => undefined);
    }
    const session = await this.open(item, file);
    signal.throwIfAborted();
    if (session) {
      const missing = new Set(session.part_urls.map((part) => part.part_number));
      item.partCount = Math.ceil(item.size / session.part_size);
      item.doneParts = item.partCount - missing.size;
      item.skippedParts = item.doneParts;
      item.completedBytes = 0;
      for (let n = 1; n <= item.partCount; n++) if (!missing.has(n)) item.completedBytes += partBytes(item.size, session.part_size, n);
      item.skippedBytes = item.completedBytes;
      this.onChange();
      await this.sendParts(item, file, session, signal);
      item.state = 'verifying';
      this.onChange();
      const sha256 = await item.hash;
      signal.throwIfAborted();
      const record = item.record!;
      await this.deps.api.complete({ upload_id: record.upload_id, etags: record.done, sha256 });
      await this.deps.records.remove(record.upload_id);
    }
    item.completedBytes = item.size;
    item.doneParts = item.partCount;
    item.state = 'done';
    this.onChange();
  }

  private async open(item: Item, file: File): Promise<UploadSession | null> {
    const { api, records } = this.deps;
    if (item.record) {
      try {
        return await api.resume(item.record.upload_id);
      } catch (error) {
        if (!(error instanceof ApiError) || (error.status !== 404 && error.status !== 409)) throw error;
        await records.remove(item.record.upload_id);
        if (error.status === 409) return null;
        item.record = null;
      }
    }
    const started = await api.init({ project_id: item.projectId, name: item.name, size: item.size });
    item.record = {
      upload_id: started.upload_id, media_id: started.media_id, project_id: item.projectId, name: item.name, size: item.size,
      last_modified: file.lastModified, part_size: started.part_size, part_count: Math.ceil(item.size / started.part_size), done: [],
    };
    await records.put(item.record);
    return started;
  }

  private async sendParts(item: Item, file: File, session: UploadSession, signal: AbortSignal) {
    const failure = new AbortController();
    const linked = AbortSignal.any([signal, failure.signal]);
    let first: unknown;
    const results = await Promise.allSettled(session.part_urls.map((part) => this.parts.run(async () => {
      try {
        await this.sendPart(item, file, session.part_size, part, linked);
      } catch (error) {
        if (!linked.aborted) { first = error; failure.abort(); }
        throw error;
      }
    })));
    if (first !== undefined) throw first;
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected) throw rejected.reason;
  }

  private async sendPart(item: Item, file: File, partSize: number, part: PartUrl, signal: AbortSignal) {
    const n = part.part_number;
    const start = (n - 1) * partSize;
    const body = file.slice(start, start + partBytes(item.size, partSize, n));
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        const etag = await this.deps.putPart(part.url, body, (loaded) => { item.inflight.set(n, loaded); this.progress(item); }, signal);
        item.inflight.delete(n);
        const record = item.record!;
        record.done = [...record.done.filter((done) => done.part_number !== n), { part_number: n, etag }];
        await this.deps.records.put(record);
        item.completedBytes += body.size;
        item.doneParts++;
        this.progress(item);
        return;
      } catch (error) {
        item.inflight.delete(n);
        if (signal.aborted || attempt >= this.delays.length) throw error;
        await sleep(this.delays[attempt], signal);
      }
    }
  }
}
