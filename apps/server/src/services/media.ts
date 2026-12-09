import { randomUUID } from 'node:crypto';
import { knownMediaKind, MEDIA_BATCH_LIMIT } from '@tempest/contracts';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import type { Part, Upload } from '../store/types.js';
import { HttpError, readers, transaction, writers, type Services } from './context.js';
import { createChain, notifyJob } from './jobs-queue.js';
import { mediaViews, thumbStrip } from './media-view.js';
import { ok, operation } from './operation.js';
import { addToLibrary } from './project-media.js';
import { actorOf, canSeeMedia, canUpload, visibleMedia } from './visibility.js';

const id = z.string().min(1);
const mediaIds = z.array(id).max(MEDIA_BATCH_LIMIT);
const partSchema = z.object({ part_number: z.number().int().positive(), etag: z.string().min(1) });
type Media = { id: string; project_id: string; name: string; kind: string; uploaded_by: string; storage_key: string; size: number; status: string; pts_table_key: string | null; proxy: string | null; audio_proxy_key: string | null; thumbs: string | null; [key: string]: unknown };
type UploadRow = { upload_id: string; store_upload_id: string; part_size: number; media_id: string };
const notFound = () => new HttpError(404, { error: 'Not found' });
const find = ({ db }: Services, mediaId: string) => db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as Media | undefined;
function visible({ db }: Services, principal: Principal, mediaId: string) {
  const media = visibleMedia<Media>(db, principal, mediaId);
  if (!media) throw notFound();
  return media;
}
const visibleAmong = ({ db }: Services, principal: Principal, ids: string[]) => [...new Set(ids)].flatMap((mediaId) => visibleMedia<Media>(db, principal, mediaId) ?? []);
async function detail({ db, store }: Services, media: Media, options?: { strip: boolean }) {
  return { ...media, url: media.status === 'uploading' ? null : await store.getUrl(media.storage_key), views: await mediaViews(db, store, media, options) };
}
const detectingAmong = ({ db }: Services, media: Media[]) => (db.prepare("SELECT DISTINCT media_id FROM jobs WHERE kind = 'scene_detect' AND status IN ('running', 'queued') AND media_id IN (SELECT value FROM json_each(?))")
  .all(JSON.stringify(media.map((item) => item.id))) as { media_id: string }[]).map((job) => job.media_id);
function pendingUpload(services: Services, principal: Principal, uploadId: string) {
  const row = services.db.prepare('SELECT * FROM uploads WHERE upload_id = ?').get(uploadId) as UploadRow | undefined;
  const media = row && find(services, row.media_id)!;
  if (!row || !media || !canSeeMedia(services.db, principal, media)) throw notFound();
  if (!canUpload(services.db, principal, media.project_id)) throw new HttpError(403, { error: 'Forbidden' });
  if (media.status !== 'uploading') throw new HttpError(409, { error: 'Upload already completed' });
  return { row, media, upload: { key: media.storage_key, uploadId: row.store_upload_id, partSize: row.part_size, size: media.size } satisfies Upload };
}
async function remaining({ store }: Services, upload: Upload, parts: Part[]) {
  const present = new Set(parts.map((part) => part.part_number));
  const numbers = Array.from({ length: Math.ceil(upload.size / upload.partSize) }, (_, i) => i + 1).filter((n) => !present.has(n));
  return store.urls(upload, numbers);
}

export const mediaOperations = [
  operation({
    tool: { name: 'media_upload_init', description: '프로젝트에 파일 올리기를 시작하고 조각별 PUT 주소를 받는다.' },
    route: { method: 'POST', url: '/api/media/upload_init' }, roles: readers.roles,
    input: z.object({ project_id: id, name: z.string().min(1).refine((v) => v !== '.' && v !== '..' && !/[\\/\0]/.test(v)), size: z.number().int().positive(), part_size: z.number().int().positive().optional() }),
    run: async (services, principal, input) => {
      const { db, store, config } = services;
      if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(input.project_id)) throw new HttpError(404, { error: 'Project not found' });
      if (!canUpload(db, principal, input.project_id)) throw new HttpError(403, { error: 'Forbidden' });
      const partSize = input.part_size ?? config.TEMPEST_PART_SIZE;
      if (Math.ceil(input.size / partSize) > 10000) throw new HttpError(400, { error: 'Too many parts' });
      const mediaId = randomUUID(); const uploadId = randomUUID(); const key = `orig/${mediaId}/${input.name}`;
      const upload = await store.init(key, partSize, input.size);
      try {
        db.exec('BEGIN');
        db.prepare('INSERT INTO media (id, project_id, name, kind, origin, uploaded_by, size, storage_key, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(mediaId, input.project_id, input.name, knownMediaKind(input.name) ?? 'video', 'upload', actorOf(principal), input.size, key, 'uploading', services.now());
        db.prepare('INSERT INTO uploads (upload_id, media_id, part_size, store_upload_id) VALUES (?, ?, ?, ?)').run(uploadId, mediaId, partSize, upload.uploadId);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); await store.abort(upload); throw error; }
      return ok({ upload_id: uploadId, media_id: mediaId, part_size: partSize, part_urls: await remaining(services, upload, []) }, 201);
    },
  }),
  operation({
    tool: { name: 'media_upload_resume', description: '끊긴 올리기를 이어 가도록 아직 안 올린 조각의 PUT 주소를 다시 받는다.' },
    route: { method: 'POST', url: '/api/media/upload_resume' }, roles: readers.roles, input: z.object({ upload_id: id }),
    run: async (services, principal, input) => {
      const item = pendingUpload(services, principal, input.upload_id);
      return ok({ upload_id: item.row.upload_id, part_size: item.row.part_size, part_urls: await remaining(services, item.upload, await services.store.list(item.upload)) });
    },
  }),
  operation({
    tool: { name: 'media_upload_complete', description: '조각을 모두 올린 뒤 sha256으로 올리기를 마치고 처리 작업을 건다.' },
    route: { method: 'POST', url: '/api/media/upload_complete' }, roles: readers.roles,
    input: z.object({ upload_id: id, etags: z.array(partSchema), sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).transform((v) => v.toLowerCase()) }),
    run: async (services, principal, input) => {
      const { db, store, now } = services;
      const item = pendingUpload(services, principal, input.upload_id);
      const stored = await store.list(item.upload); const byNumber = new Map(stored.map((part) => [part.part_number, part]));
      for (const part of input.etags) byNumber.set(part.part_number, part);
      const parts = [...byNumber.values()].sort((a, b) => a.part_number - b.part_number);
      if (parts.length !== Math.ceil(item.upload.size / item.upload.partSize) || parts.some((part, i) => part.part_number !== i + 1)) throw new HttpError(409, { error: 'Incomplete upload' });
      if (!await store.complete(item.upload, parts, input.sha256)) throw new HttpError(409, { error: 'Checksum or size mismatch' });
      const jobs = transaction(db, () => {
        db.prepare('UPDATE uploads SET parts = ? WHERE upload_id = ?').run(JSON.stringify(parts), item.row.upload_id);
        const created = createChain(db, now(), item.media);
        db.prepare('UPDATE media SET status = ?, sha256 = ? WHERE id = ?').run(created.length ? 'transcoding' : 'uploaded', input.sha256, item.media.id);
        if (!item.media.uploaded_by.startsWith('invite:')) addToLibrary(db, item.media.project_id, [item.media.id], item.media.uploaded_by, now());
        return created;
      });
      for (const jobId of jobs) notifyJob(services, jobId);
      return ok(find(services, item.media.id));
    },
  }),
  operation({
    tool: { name: 'media_list', description: '보이는 미디어 목록을 돌려준다. project_id로 좁힐 수 있다.' },
    route: { method: 'GET', url: '/api/media' }, roles: readers.roles, input: z.object({ project_id: z.string().optional() }),
    run: ({ db }, principal, input) => {
      const rows = (input.project_id
        ? db.prepare('SELECT * FROM media WHERE trashed_at IS NULL AND project_id = ?').all(input.project_id)
        : db.prepare('SELECT * FROM media WHERE trashed_at IS NULL').all()) as Media[];
      return ok(rows.filter((media) => canSeeMedia(db, principal, media)));
    },
  }),
  operation({
    tool: { name: 'media_get', description: '미디어 하나의 정보와 원본, 프록시, 썸네일, 씬 클립 주소를 돌려준다.' },
    route: { method: 'GET', url: '/api/media/:media_id' }, roles: readers.roles, input: z.object({ media_id: id }),
    run: async (services, principal, input) => ok(await detail(services, visible(services, principal, input.media_id))),
  }),
  operation({
    route: { method: 'POST', url: '/api/media/details' }, roles: readers.roles, input: z.object({ media_ids: mediaIds }),
    run: async (services, principal, input) => {
      const media = visibleAmong(services, principal, input.media_ids);
      return ok({ media: await Promise.all(media.map((item) => detail(services, item, { strip: false }))), detecting: detectingAmong(services, media) });
    },
  }),
  operation({
    route: { method: 'POST', url: '/api/media/thumbs' }, roles: readers.roles, input: z.object({ media_ids: mediaIds }),
    run: async (services, principal, input) => {
      const strips = visibleAmong(services, principal, input.media_ids).map(async (media) => [media.id, await thumbStrip(services.store, media)] as const);
      return ok({ thumbs: Object.fromEntries(await Promise.all(strips)) });
    },
  }),
  operation({
    route: { method: 'GET', url: '/api/media/:media_id/thumbs' }, roles: readers.roles, input: z.object({ media_id: id }),
    run: async (services, principal, input) => ok({ thumbs: await thumbStrip(services.store, visible(services, principal, input.media_id)) }),
  }),
  operation({
    route: { method: 'POST', url: '/api/media/:media_id/url' }, roles: readers.roles, input: z.object({ media_id: id }),
    run: async (services, principal, input) => {
      const media = visible(services, principal, input.media_id);
      if (media.status === 'uploading') throw new HttpError(409, { error: 'Upload incomplete' });
      return ok({ url: await services.store.getUrl(media.storage_key) });
    },
  }),
  operation({
    tool: { name: 'media_move', description: '미디어를 다른 프로젝트로 옮긴다. 객체는 그대로 둔다.' },
    route: { method: 'POST', url: '/api/media/:media_id/move' }, roles: writers.roles, input: z.object({ media_id: id, project_id: id }),
    run: (services, _principal, input) => {
      if (!find(services, input.media_id) || !services.db.prepare('SELECT id FROM projects WHERE id = ?').get(input.project_id)) throw notFound();
      services.db.prepare('UPDATE media SET project_id = ? WHERE id = ?').run(input.project_id, input.media_id);
      return ok(find(services, input.media_id));
    },
  }),
];
