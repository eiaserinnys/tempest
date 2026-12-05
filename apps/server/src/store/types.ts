export type Part = { part_number: number; etag: string };
export type Upload = { key: string; uploadId: string; partSize: number; size: number };
export interface ObjectStore {
  init(key: string, partSize: number, size: number): Promise<Upload>;
  urls(upload: Upload, partNumbers: number[]): Promise<{ part_number: number; url: string }[]>;
  list(upload: Upload): Promise<Part[]>;
  complete(upload: Upload, parts: Part[], sha256: string): Promise<boolean>;
  abort(upload: Upload): Promise<void>;
  getUrl(key: string, expiresSec?: number, downloadName?: string): Promise<string>;
  putUrl(key: string): Promise<string>;
  readLocation(key: string): Promise<string>;
}
