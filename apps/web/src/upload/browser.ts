import { api } from '../api';
import type { Hasher, PutPart, RecordStore, UploadApi, UploadRecord } from './uploader';

const DB_NAME = 'tempest-uploads';
const STORE = 'uploads';

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'upload_id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transact<T>(db: Promise<IDBDatabase>, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) {
  return db.then((opened) => new Promise<T>((resolve, reject) => {
    const tx = opened.transaction(STORE, mode);
    const request = work(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export function indexedDbRecords(): RecordStore {
  const db = openDb();
  return {
    list: () => transact(db, 'readonly', (store) => store.getAll() as IDBRequest<UploadRecord[]>),
    put: async (record) => { await transact(db, 'readwrite', (store) => store.put(record)); },
    remove: async (uploadId) => { await transact(db, 'readwrite', (store) => store.delete(uploadId)); },
  };
}

export const xhrPutPart: PutPart = (url, body, onProgress, signal) => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open('PUT', url);
  xhr.setRequestHeader('content-type', 'application/octet-stream');
  xhr.upload.onprogress = (event) => onProgress(event.loaded);
  xhr.onload = () => {
    const etag = xhr.getResponseHeader('etag');
    if (xhr.status >= 200 && xhr.status < 300 && etag) resolve(etag);
    else reject(new Error(`PUT ${xhr.status}${etag ? '' : ' without ETag'}`));
  };
  xhr.onerror = () => reject(new Error('PUT network error'));
  xhr.onabort = () => reject(signal.reason);
  signal.addEventListener('abort', () => xhr.abort(), { once: true });
  xhr.send(body);
});

export const workerHash: Hasher = (file, signal) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL('./hash-worker.ts', import.meta.url), { type: 'module' });
  const stop = () => { worker.terminate(); reject(signal.reason); };
  signal.addEventListener('abort', stop, { once: true });
  worker.onmessage = (event: MessageEvent<string>) => { signal.removeEventListener('abort', stop); worker.terminate(); resolve(event.data); };
  worker.onerror = (event) => { signal.removeEventListener('abort', stop); worker.terminate(); reject(new Error(event.message)); };
  worker.postMessage(file);
});

export const uploadApi: UploadApi = { init: api.uploadInit, resume: api.uploadResume, complete: api.uploadComplete };
