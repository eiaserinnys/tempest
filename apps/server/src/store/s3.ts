import { AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, GetObjectCommand, HeadObjectCommand, ListPartsCommand, PutObjectCommand, S3Client, UploadPartCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectStore, Part, Upload } from './types.js';
import type { Config } from '../config.js';
import { attachment, contentType } from './content-type.js';

type Client = Pick<S3Client, 'send'>;
const WINDOW_SEC = 24 * 60 * 60;
const MAX_EXPIRES_SEC = 7 * 24 * 60 * 60;
const REUSE_LIMIT = 50_000;
export class S3Store implements ObjectStore {
  private client: Client;
  private reusable = new Map<string, string>();
  constructor(private config: Config, client?: Client, private presign: typeof getSignedUrl = getSignedUrl) {
    this.client = client ?? new S3Client({ region: 'auto', endpoint: config.R2_ENDPOINT, credentials: { accessKeyId: config.R2_ACCESS_KEY_ID!, secretAccessKey: config.R2_SECRET_ACCESS_KEY! }, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' });
  }
  async init(key: string, partSize: number, size: number): Promise<Upload> {
    const result = await this.client.send(new CreateMultipartUploadCommand({ Bucket: this.config.R2_BUCKET, Key: key, ContentType: contentType(key) }));
    if (!result.UploadId) throw new Error('S3 did not return an upload ID');
    return { key, uploadId: result.UploadId, partSize, size };
  }
  async urls(upload: Upload, numbers: number[]) {
    return Promise.all(numbers.map(async (part_number) => ({ part_number, url: await this.presign(this.client as S3Client, new UploadPartCommand({ Bucket: this.config.R2_BUCKET, Key: upload.key, UploadId: upload.uploadId, PartNumber: part_number }), { expiresIn: 3600 }) })));
  }
  async list(upload: Upload): Promise<Part[]> {
    const parts: Part[] = []; let marker: string | undefined;
    do {
      const result = await this.client.send(new ListPartsCommand({ Bucket: this.config.R2_BUCKET, Key: upload.key, UploadId: upload.uploadId, PartNumberMarker: marker }));
      parts.push(...(result.Parts ?? []).map((p) => ({ part_number: p.PartNumber!, etag: p.ETag! })));
      marker = result.IsTruncated ? result.NextPartNumberMarker : undefined;
    } while (marker);
    return parts;
  }
  async complete(upload: Upload, parts: Part[]) {
    await this.client.send(new CompleteMultipartUploadCommand({ Bucket: this.config.R2_BUCKET, Key: upload.key, UploadId: upload.uploadId, MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.part_number, ETag: p.etag })) } }));
    const result = await this.client.send(new HeadObjectCommand({ Bucket: this.config.R2_BUCKET, Key: upload.key }));
    return result.ContentLength === upload.size;
  }
  async abort(upload: Upload) { await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.config.R2_BUCKET, Key: upload.key, UploadId: upload.uploadId })); }
  async putUrl(key: string) { return this.presign(this.client as S3Client, new PutObjectCommand({ Bucket: this.config.R2_BUCKET, Key: key }), { expiresIn: 3600 }); }
  async readLocation(key: string) { return this.getUrl(key); }
  async getUrl(key: string, expiresSec = 3600, downloadName?: string) {
    if (WINDOW_SEC + expiresSec > MAX_EXPIRES_SEC) return this.signGet(key, downloadName, expiresSec);
    const now = Date.now();
    const windowStart = now - (now % (WINDOW_SEC * 1000));
    const id = JSON.stringify([windowStart, key, expiresSec, downloadName]);
    const held = this.reusable.get(id);
    if (held) return held;
    const url = await this.signGet(key, downloadName, WINDOW_SEC + expiresSec, new Date(windowStart));
    if (this.reusable.size >= REUSE_LIMIT) this.reusable.delete(this.reusable.keys().next().value!);
    this.reusable.set(id, url);
    return url;
  }
  private signGet(key: string, downloadName: string | undefined, expiresIn: number, signingDate?: Date) {
    const command = new GetObjectCommand({ Bucket: this.config.R2_BUCKET, Key: key, ResponseContentDisposition: downloadName ? attachment(downloadName) : undefined, ResponseCacheControl: `private, max-age=${expiresIn}, immutable` });
    return this.presign(this.client as S3Client, command, { expiresIn, signingDate });
  }
}
