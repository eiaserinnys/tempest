import { claimRequest, completeRequest, failRequest, heartbeatRequest, jobResults, putUrlRequest, type JobKind, type PeaksResponse } from '@tempest/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, readers, transaction, writers, type Services } from './context.js';
import { lastJobRowid, notifyNewJobs } from './docs.js';
import { applyJobResult } from './job-results.js';
import { ok, operation } from './operation.js';
import { claimNext, createChain, enqueue, failChain, findJob, jobView, latestJob, notifyJob, ownedJob, requeueStale, settleMedia, type JobRow } from './jobs-queue.js';
import { canSeeProject, visibleMedia } from './visibility.js';

type MediaRow = { id: string; project_id: string; name: string; kind: string; status: string; uploaded_by: string; storage_key: string; pts_table_key: string | null; proxy: string | null; music: string | null; trashed_at: string | null };
const runner = { runner: true };
const COMPLETE_BODY_LIMIT = 16 * 1024 * 1024;

function allowedKey(job: JobRow, key: string) {
  if (key.split('/').some((part) => part === '' || part === '.' || part === '..')) return false;
  const m = job.media_id; const sceneId = (JSON.parse(job.args) as { scene_id?: string }).scene_id;
  const prefix: Partial<Record<JobKind, string>> = { probe: `pts/${m}`, thumbs: `thumb/${m}/`, proxy: `proxy/${m}`, audio_proxy: `proxy/${m}`, scene_clip: `scene/${sceneId}`, render: `render/${job.project_id}/` };
  const base = prefix[job.kind];
  if (!base) return false;
  return base.endsWith('/') ? key.startsWith(base) : key === base || key.startsWith(`${base}.`);
}

export function registerJobs(app: FastifyInstance, services: Services) {
  const { db, store, now } = services;
  const sweep = () => { for (const { id } of requeueStale(db, now())) notifyJob(services, id); };
  const timer = setInterval(() => {
    try { sweep(); } catch (error) { console.error('Job sweep failed, retrying on the next interval', error); }
  }, 60_000); timer.unref();
  app.addHook('onClose', async () => { clearInterval(timer); });

  async function inputs(job: JobRow) {
    if (job.kind === 'render') {
      const args = JSON.parse(job.args) as { media: Record<string, unknown>; fonts?: { id: string }[] };
      const wanted = [...Object.keys(args.media).map((id) => ['src', id]), ...(args.fonts ?? []).map((font) => ['font', font.id])];
      const select = db.prepare('SELECT storage_key FROM media WHERE id = ?');
      return Object.fromEntries(await Promise.all(wanted.map(async ([prefix, id]) => [`${prefix}:${id}`, await store.getUrl((select.get(id) as { storage_key: string }).storage_key)])));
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
  app.post<{ Params: { job_id: string } }>('/api/jobs/:job_id/heartbeat', { config: runner }, async (request, reply) => {
    const body = heartbeatRequest.parse(request.body); sweep();
    if (!ownedJob(db, request.params.job_id, body.worker_id)) return reply.code(409).send({ error: 'Job is not held by this worker' });
    db.prepare('UPDATE jobs SET heartbeat_at = ?, progress = ?, updated_at = ? WHERE id = ?').run(now(), body.progress, now(), request.params.job_id);
    notifyJob(services, request.params.job_id); return { ok: true };
  });
  app.post<{ Params: { job_id: string } }>('/api/jobs/:job_id/put-url', { config: runner }, async (request, reply) => {
    const body = putUrlRequest.parse(request.body); const job = ownedJob(db, request.params.job_id, body.worker_id);
    if (!job) return reply.code(409).send({ error: 'Job is not held by this worker' });
    if (!allowedKey(job, body.key)) return reply.code(400).send({ error: 'Key outside the prefix allowed for this job kind' });
    return { url: await store.putUrl(body.key), key: body.key };
  });
  app.post<{ Params: { job_id: string } }>('/api/jobs/:job_id/complete', { config: runner, bodyLimit: COMPLETE_BODY_LIMIT }, async (request, reply) => {
    const body = completeRequest.parse(request.body); const job = ownedJob(db, request.params.job_id, body.worker_id);
    if (!job) return reply.code(409).send({ error: 'Job is not held by this worker' });
    const result = jobResults[job.kind].safeParse(body.result);
    if (!result.success) return reply.code(400).send({ error: 'Invalid result', details: result.error.issues });
    const since = lastJobRowid(services);
    transaction(db, () => {
      const stored = applyJobResult(db, now(), job, result.data);
      db.prepare("UPDATE jobs SET status = 'done', progress = 1, result = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(stored), now(), job.id);
      settleMedia(db, job.media_id);
    });
    notifyJob(services, job.id); notifyNewJobs(services, since); return { ok: true };
  });
  app.post<{ Params: { job_id: string } }>('/api/jobs/:job_id/fail', { config: runner }, async (request, reply) => {
    const body = failRequest.parse(request.body);
    const job = ownedJob(db, request.params.job_id, body.worker_id);
    if (!job) return reply.code(409).send({ error: 'Job is not held by this worker' });
    const folded = transaction(db, () => { const rows = failChain(db, now(), job.id, body.error); settleMedia(db, job.media_id); return rows; });
    for (const id of [request.params.job_id, ...folded.map((row) => row.id)]) notifyJob(services, id);
    return { ok: true };
  });

}

const id = z.string().min(1);
const notFound = () => new HttpError(404, { error: 'Not found' });

export const jobOperations = [
  operation({
    tool: { name: 'job_status', description: '작업 하나의 상태, 진행률, 오류를 돌려준다.' },
    route: { method: 'GET', url: '/api/jobs/:job_id' }, roles: readers.roles, input: z.object({ job_id: id }),
    run: ({ db }, principal, input) => {
      const job = findJob(db, input.job_id);
      const visible = job && (job.media_id ? visibleMedia(db, principal, job.media_id) : job.project_id && canSeeProject(db, principal, job.project_id));
      if (!job || !visible) throw notFound();
      return ok(jobView(db, job));
    },
  }),
  operation({
    route: { method: 'GET', url: '/api/media/:media_id/jobs' }, roles: readers.roles, input: z.object({ media_id: id }),
    run: ({ db }, principal, input) => {
      if (!visibleMedia(db, principal, input.media_id)) throw notFound();
      return ok((db.prepare('SELECT * FROM jobs WHERE media_id = ? ORDER BY rowid').all(input.media_id) as JobRow[]).map((job) => jobView(db, job)));
    },
  }),
  operation({
    tool: { name: 'marker_analyze_music', description: '음악 미디어의 BPM과 첫 박 오프셋을 돌려준다. 아직 없으면 분석 작업을 건다.' },
    route: { method: 'POST', url: '/api/media/:media_id/analyze_music' }, roles: writers.roles, input: z.object({ media_id: id }),
    run: (services, principal, input) => {
      const { db, now } = services;
      const media = visibleMedia<MediaRow>(db, principal, input.media_id);
      if (!media) throw notFound();
      if (media.music) return ok({ result: JSON.parse(media.music) });
      const pending = latestJob(db, media.id, 'music_analyze');
      if (pending && (pending.status === 'queued' || pending.status === 'running')) return ok({ job: jobView(db, pending) }, 202);
      const probe = latestJob(db, media.id, 'probe');
      if (!probe) throw new HttpError(409, { error: 'Media has no probe job' });
      const jobId = enqueue(db, now(), 'music_analyze', media.id, probe.id); notifyJob(services, jobId);
      return ok({ job: jobView(db, findJob(db, jobId)!) }, 202);
    },
  }),
  operation({
    route: { method: 'GET', url: '/api/media/:media_id/peaks' }, roles: readers.roles, input: z.object({ media_id: id }),
    run: (services, principal, input) => {
      const { db, now } = services;
      const media = visibleMedia<MediaRow>(db, principal, input.media_id);
      if (!media || media.trashed_at || (media.kind !== 'audio' && media.kind !== 'video')) throw notFound();
      const answer = (body: PeaksResponse) => ok(body, body.status === 'pending' ? 202 : 200);
      const row = db.prepare('SELECT interval, peaks FROM media_peaks WHERE media_id = ?').get(media.id) as { interval: number; peaks: string } | undefined;
      if (row) return answer({ status: 'ready', interval: row.interval, peaks: JSON.parse(row.peaks) as number[] });
      const latest = latestJob(db, media.id, 'peaks');
      if (latest?.status === 'failed') return answer({ status: 'failed' });
      if (latest && (latest.status === 'queued' || latest.status === 'running')) return answer({ status: 'pending', job: jobView(db, latest) });
      const probe = latestJob(db, media.id, 'probe');
      if (!probe) throw new HttpError(409, { error: 'Media has no probe job' });
      const jobId = enqueue(db, now(), 'peaks', media.id, probe.id); notifyJob(services, jobId);
      return answer({ status: 'pending', job: jobView(db, findJob(db, jobId)!) });
    },
  }),
  operation({
    tool: { name: 'media_retry', description: '처리에 실패한 미디어의 작업 사슬을 새로 걸어 다시 처리한다. failed 상태만 받는다.' },
    route: { method: 'POST', url: '/api/media/:media_id/retry' }, roles: writers.roles, input: z.object({ media_id: id }),
    run: (services, principal, input) => {
      const { db, now } = services;
      const media = visibleMedia<MediaRow>(db, principal, input.media_id);
      if (!media) throw notFound();
      if (media.status !== 'failed') throw new HttpError(409, { error: 'Media is not failed' });
      const jobs = transaction(db, () => {
        db.prepare("UPDATE media SET status = 'transcoding' WHERE id = ?").run(media.id);
        return createChain(db, now(), media);
      });
      for (const jobId of jobs) notifyJob(services, jobId);
      return ok({ media_id: media.id, status: 'transcoding', jobs: jobs.map((jobId) => jobView(db, findJob(db, jobId)!)) });
    },
  }),
];
