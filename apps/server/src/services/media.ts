import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Part, Upload } from '../store/types.js';
import { readers, transaction, type Services } from './context.js';
import { createChain, notifyJob } from './jobs-queue.js';
import { mediaViews } from './media-view.js';
import { actorOf, canSeeMedia, canUpload, visibleMedia } from './visibility.js';

const id = z.string().min(1);
const partSchema = z.object({ part_number: z.number().int().positive(), etag: z.string().min(1) });
type Media = { id: string; project_id: string; kind: string; uploaded_by: string; storage_key: string; size: number; status: string; pts_table_key: string | null; proxy: string | null; thumbs: string | null; [key: string]: unknown };
type UploadRow = { upload_id: string; store_upload_id: string; part_size: number; media_id: string };
function kind(name: string) {
  const ext = extname(name).toLowerCase();
  if (['.mp3', '.wav', '.aac', '.m4a', '.flac', '.ogg'].includes(ext)) return 'audio';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'image';
  return ext === '.prproj' ? 'prproj' : 'video';
}
export function registerMedia(app: FastifyInstance, services: Services) {
  const { db, store, config, now } = services;
  const find = (mediaId: string) => db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as Media | undefined;
  const visible = (request: FastifyRequest, mediaId: string) => visibleMedia<Media>(db, request.principal!, mediaId);
  const uploaded = (uploadId: string) => {
    const row = db.prepare('SELECT * FROM uploads WHERE upload_id = ?').get(uploadId) as UploadRow | undefined;
    if (!row) return undefined;
    const media = find(row.media_id)!;
    return { row, media, upload: { key: media.storage_key, uploadId: row.store_upload_id, partSize: row.part_size, size: media.size } satisfies Upload };
  };
  const remaining = async (upload: Upload, parts: Part[]) => {
    const present = new Set(parts.map((part) => part.part_number));
    const numbers = Array.from({ length: Math.ceil(upload.size / upload.partSize) }, (_, i) => i + 1).filter((n) => !present.has(n));
    return store.urls(upload, numbers);
  };
  app.post('/api/media/upload_init', { config: readers }, async (request, reply) => {
    const body = z.object({ project_id: id, name: z.string().min(1).refine((v) => v !== '.' && v !== '..' && !/[\\/\0]/.test(v)), size: z.number().int().positive(), part_size: z.number().int().positive().optional() }).parse(request.body);
    if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(body.project_id)) return reply.code(404).send({ error: 'Project not found' });
    if (!canUpload(db, request.principal!, body.project_id)) return reply.code(403).send({ error: 'Forbidden' });
    const partSize = body.part_size ?? config.TEMPEST_PART_SIZE;
    if (Math.ceil(body.size / partSize) > 10000) return reply.code(400).send({ error: 'Too many parts' });
    const mediaId = randomUUID(); const uploadId = randomUUID(); const key = `orig/${mediaId}/${body.name}`;
    const upload = await store.init(key, partSize, body.size);
    try {
      db.exec('BEGIN');
      db.prepare('INSERT INTO media (id, project_id, name, kind, origin, uploaded_by, size, storage_key, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(mediaId, body.project_id, body.name, kind(body.name), 'upload', actorOf(request.principal!), body.size, key, 'uploading');
      db.prepare('INSERT INTO uploads (upload_id, media_id, part_size, store_upload_id) VALUES (?, ?, ?, ?)').run(uploadId, mediaId, partSize, upload.uploadId);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); await store.abort(upload); throw error; }
    return reply.code(201).send({ upload_id: uploadId, media_id: mediaId, part_size: partSize, part_urls: await remaining(upload, []) });
  });
  app.post('/api/media/upload_resume', { config: readers }, async (request, reply) => {
    const body = z.object({ upload_id: id }).parse(request.body); const item = uploaded(body.upload_id);
    if (!item || !canSeeMedia(db, request.principal!, item.media)) return reply.code(404).send({ error: 'Not found' });
    if (!canUpload(db, request.principal!, item.media.project_id)) return reply.code(403).send({ error: 'Forbidden' });
    if (item.media.status !== 'uploading') return reply.code(409).send({ error: 'Upload already completed' });
    return { upload_id: item.row.upload_id, part_size: item.row.part_size, part_urls: await remaining(item.upload, await store.list(item.upload)) };
  });
  app.post('/api/media/upload_complete', { config: readers }, async (request, reply) => {
    const body = z.object({ upload_id: id, etags: z.array(partSchema), sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).transform((v) => v.toLowerCase()) }).parse(request.body);
    const item = uploaded(body.upload_id);
    if (!item || !canSeeMedia(db, request.principal!, item.media)) return reply.code(404).send({ error: 'Not found' });
    if (!canUpload(db, request.principal!, item.media.project_id)) return reply.code(403).send({ error: 'Forbidden' });
    if (item.media.status !== 'uploading') return reply.code(409).send({ error: 'Upload already completed' });
    const stored = await store.list(item.upload); const byNumber = new Map(stored.map((part) => [part.part_number, part]));
    for (const part of body.etags) byNumber.set(part.part_number, part);
    const parts = [...byNumber.values()].sort((a, b) => a.part_number - b.part_number);
    if (parts.length !== Math.ceil(item.upload.size / item.upload.partSize) || parts.some((part, i) => part.part_number !== i + 1)) return reply.code(409).send({ error: 'Incomplete upload' });
    if (!await store.complete(item.upload, parts, body.sha256)) return reply.code(409).send({ error: 'Checksum or size mismatch' });
    const jobs = transaction(db, () => {
      db.prepare('UPDATE uploads SET parts = ? WHERE upload_id = ?').run(JSON.stringify(parts), item.row.upload_id);
      const created = createChain(db, now(), item.media);
      db.prepare('UPDATE media SET status = ?, sha256 = ? WHERE id = ?').run(created.length ? 'transcoding' : 'uploaded', body.sha256, item.media.id);
      return created;
    });
    for (const jobId of jobs) notifyJob(services, jobId);
    return find(item.media.id);
  });
  app.get<{ Querystring: { project_id?: string } }>('/api/media', { config: readers }, async (request) => {
    const all = db.prepare('SELECT * FROM media').all() as Media[];
    return all.filter((media) => (!request.query.project_id || media.project_id === request.query.project_id) && canSeeMedia(db, request.principal!, media));
  });
  app.get<{ Params: { id: string } }>('/api/media/:id', { config: readers }, async (request, reply) => {
    const media = visible(request, request.params.id);
    if (!media) return reply.code(404).send({ error: 'Not found' });
    return { ...media, url: media.status === 'uploading' ? null : await store.getUrl(media.storage_key), views: await mediaViews(db, store, media) };
  });
  app.post<{ Params: { id: string } }>('/api/media/:id/url', { config: readers }, async (request, reply) => {
    const media = visible(request, request.params.id);
    if (!media) return reply.code(404).send({ error: 'Not found' });
    if (media.status === 'uploading') return reply.code(409).send({ error: 'Upload incomplete' });
    return { url: await store.getUrl(media.storage_key) };
  });
  app.post<{ Params: { id: string } }>('/api/media/:id/move', { config: { roles: ['director', 'agent'] } }, async (request, reply) => {
    const body = z.object({ project_id: id }).parse(request.body);
    if (!find(request.params.id) || !db.prepare('SELECT id FROM projects WHERE id = ?').get(body.project_id)) return reply.code(404).send({ error: 'Not found' });
    db.prepare('UPDATE media SET project_id = ? WHERE id = ?').run(body.project_id, request.params.id);
    return find(request.params.id);
  });
}
