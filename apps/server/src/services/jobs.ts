import { claimRequest, completeRequest, failRequest, heartbeatRequest, jobResults, putUrlRequest, type JobKind } from '@tempest/contracts';
import type { FastifyInstance } from 'fastify';
import { readers, transaction, writers, type Services } from './context.js';
import { applyJobResult } from './job-results.js';
import { claimNext, enqueue, failChain, findJob, jobView, latestJob, notifyJob, ownedJob, requeueStale, settleMedia, type JobRow } from './jobs-queue.js';
import { canSeeProject, visibleMedia } from './visibility.js';

type MediaRow = { id: string; project_id: string; uploaded_by: string; storage_key: string; pts_table_key: string | null; proxy: string | null; music: string | null };
const runner = { runner: true };
const COMPLETE_BODY_LIMIT = 16 * 1024 * 1024;

function allowedKey(job: JobRow, key: string) {
  if (key.split('/').some((part) => part === '' || part === '.' || part === '..')) return false;
  const m = job.media_id; const sceneId = (JSON.parse(job.args) as { scene_id?: string }).scene_id;
  const prefix: Partial<Record<JobKind, string>> = { probe: `pts/${m}`, thumbs: `thumb/${m}/`, proxy: `proxy/${m}`, scene_clip: `scene/${sceneId}`, render: `render/${job.project_id}/` };
  const base = prefix[job.kind];
  if (!base) return false;
  return base.endsWith('/') ? key.startsWith(base) : key === base || key.startsWith(`${base}.`);
}

export function registerJobs(app: FastifyInstance, services: Services) {
  const { db, store, now } = services;
  const sweep = () => { for (const { id } of requeueStale(db, now())) notifyJob(services, id); };
  const timer = setInterval(sweep, 60_000); timer.unref();
  app.addHook('onClose', async () => { clearInterval(timer); });

  async function inputs(job: JobRow) {
    if (job.kind === 'render') {
      const used = Object.keys((JSON.parse(job.args) as { media: Record<string, unknown> }).media);
      const rows = used.map((id) => db.prepare('SELECT id, storage_key FROM media WHERE id = ?').get(id) as { id: string; storage_key: string });
      return Object.fromEntries(await Promise.all(rows.map(async (row) => [`src:${row.id}`, await store.getUrl(row.storage_key)])));
    }
    const media = db.prepare('SELECT * FROM media WHERE id = ?').get(job.media_id) as MediaRow;
    const proxyKey = media.proxy ? (JSON.parse(media.proxy) as { key: string }).key : null;
    if (job.kind === 'scene_detect' || job.kind === 'scene_clip') return proxyKey ? { proxy: await store.getUrl(proxyKey) } : {};
    const source = await store.getUrl(media.storage_key);
    return job.kind === 'proxy' && media.pts_table_key ? { source, pts: await store.getUrl(media.pts_table_key) } : { source };
  }

  app.post('/api/jobs/claim', { config: runner }, async (request, reply) => {
    const body = claimRequest.parse(request.body); sweep();
    const job = claimNext(db, now(), body.worker_id, body.kinds);
    if (!job) return reply.code(204).send();
    notifyJob(services, job.id); const view = jobView(db, job);
    return { job: { id: job.id, kind: job.kind, media_id: job.media_id, project_id: view.project_id, args: JSON.parse(job.args), inputs: await inputs(job) } };
  });
  app.post<{ Params: { id: string } }>('/api/jobs/:id/heartbeat', { config: runner }, async (request, reply) => {
    const body = heartbeatRequest.parse(request.body); sweep();
    if (!ownedJob(db, request.params.id, body.worker_id)) return reply.code(409).send({ error: 'Job is not held by this worker' });
    db.prepare('UPDATE jobs SET heartbeat_at = ?, progress = ?, updated_at = ? WHERE id = ?').run(now(), body.progress, now(), request.params.id);
    notifyJob(services, request.params.id); return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/jobs/:id/put-url', { config: runner }, async (request, reply) => {
    const body = putUrlRequest.parse(request.body); const job = ownedJob(db, request.params.id, body.worker_id);
    if (!job) return reply.code(409).send({ error: 'Job is not held by this worker' });
    if (!allowedKey(job, body.key)) return reply.code(400).send({ error: 'Key outside the prefix allowed for this job kind' });
    return { url: await store.putUrl(body.key), key: body.key };
  });
  app.post<{ Params: { id: string } }>('/api/jobs/:id/complete', { config: runner, bodyLimit: COMPLETE_BODY_LIMIT }, async (request, reply) => {
    const body = completeRequest.parse(request.body); const job = ownedJob(db, request.params.id, body.worker_id);
    if (!job) return reply.code(409).send({ error: 'Job is not held by this worker' });
    const result = jobResults[job.kind].safeParse(body.result);
    if (!result.success) return reply.code(400).send({ error: 'Invalid result', details: result.error.issues });
    transaction(db, () => {
      applyJobResult(db, now(), job, result.data);
      db.prepare("UPDATE jobs SET status = 'done', progress = 1, result = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(result.data), now(), job.id);
      settleMedia(db, job.media_id);
    });
    notifyJob(services, job.id); return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/jobs/:id/fail', { config: runner }, async (request, reply) => {
    const body = failRequest.parse(request.body);
    const job = ownedJob(db, request.params.id, body.worker_id);
    if (!job) return reply.code(409).send({ error: 'Job is not held by this worker' });
    const folded = transaction(db, () => { const rows = failChain(db, now(), job.id, body.error); settleMedia(db, job.media_id); return rows; });
    for (const id of [request.params.id, ...folded.map((row) => row.id)]) notifyJob(services, id);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>('/api/jobs/:id', { config: readers }, async (request, reply) => {
    const job = findJob(db, request.params.id);
    const visible = job && (job.media_id ? visibleMedia(db, request.principal!, job.media_id) : job.project_id && canSeeProject(db, request.principal!, job.project_id));
    if (!job || !visible) return reply.code(404).send({ error: 'Not found' });
    return jobView(db, job);
  });
  app.get<{ Params: { id: string } }>('/api/media/:id/jobs', { config: readers }, async (request, reply) => {
    if (!visibleMedia(db, request.principal!, request.params.id)) return reply.code(404).send({ error: 'Not found' });
    return (db.prepare('SELECT * FROM jobs WHERE media_id = ? ORDER BY rowid').all(request.params.id) as JobRow[]).map((job) => jobView(db, job));
  });
  app.post<{ Params: { id: string } }>('/api/media/:id/analyze_music', { config: writers }, async (request, reply) => {
    const media = visibleMedia<MediaRow>(db, request.principal!, request.params.id);
    if (!media) return reply.code(404).send({ error: 'Not found' });
    if (media.music) return { result: JSON.parse(media.music) };
    const pending = latestJob(db, media.id, 'music_analyze');
    if (pending && (pending.status === 'queued' || pending.status === 'running')) return reply.code(202).send({ job: jobView(db, pending) });
    const probe = latestJob(db, media.id, 'probe');
    if (!probe) return reply.code(409).send({ error: 'Media has no probe job' });
    const id = enqueue(db, now(), 'music_analyze', media.id, probe.id); notifyJob(services, id);
    return reply.code(202).send({ job: jobView(db, findJob(db, id)!) });
  });
}
