import { randomUUID } from 'node:crypto';
import type { JobKind, JobStatus } from '@tempest/contracts';
import type { Database } from '../db.js';
import type { Services } from './context.js';

export const STALE_MS = 5 * 60 * 1000;
export type JobRow = { id: string; kind: JobKind; media_id: string | null; project_id: string | null; args: string; depends_on: string | null; priority: number; status: JobStatus; progress: number; worker_id: string | null; heartbeat_at: number | null; result: string | null; error: string | null; created_at: number; updated_at: number };
const defaults: Record<JobKind, { priority: number; args: object }> = {
  probe: { priority: 0, args: {} },
  thumbs: { priority: 1, args: { interval: 1 } },
  music_analyze: { priority: 1, args: {} },
  proxy: { priority: 2, args: { height: 720, bitrate: '3M', gop: 15 } },
  scene_detect: { priority: 3, args: { detector: 'adaptive', adaptive_threshold: 2.5, min_scene_len: 15, same_picture: 0.65 } },
  scene_clip: { priority: 5, args: { height: 360, bitrate: '1M' } },
  render: { priority: 7, args: {} },
  prproj_parse: { priority: 1, args: {} },
  font_probe: { priority: 1, args: {} },
  peaks: { priority: 1, args: {} },
  audio_proxy: { priority: 2, args: { bitrate: '192k' } },
};
const settledBy: Record<string, JobKind[]> = { video: ['probe', 'proxy'], audio: ['probe'], image: ['probe'], prproj: ['prproj_parse'], font: ['font_probe'] };

export const findJob = (db: Database, id: string) => db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
export function jobView(db: Database, job: JobRow) {
  const media = job.media_id ? db.prepare('SELECT project_id FROM media WHERE id = ?').get(job.media_id) as { project_id: string } | undefined : undefined;
  const { doc: _doc, media: _media, ...args } = JSON.parse(job.args) as Record<string, unknown>;
  return {
    id: job.id, kind: job.kind, status: job.status, progress: job.progress, media_id: job.media_id, project_id: job.project_id ?? media?.project_id ?? null,
    priority: job.priority, depends_on: job.depends_on, args, error: job.error, result: job.result ? JSON.parse(job.result) : null,
    worker_id: job.worker_id, created_at: new Date(job.created_at).toISOString(), updated_at: new Date(job.updated_at).toISOString(),
  };
}
export function notifyJob({ db, events }: Services, id: string) {
  const job = findJob(db, id); if (!job) return;
  const view = jobView(db, job); events.publish(view.project_id, { type: 'job', job: view });
}

export function enqueue(db: Database, now: number, kind: JobKind, mediaId: string | null, dependsOn: string | null, overrides: { priority?: number; args?: object; projectId?: string } = {}) {
  const id = randomUUID();
  db.prepare('INSERT INTO jobs (id, kind, media_id, project_id, args, depends_on, priority, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, kind, mediaId, overrides.projectId ?? null, JSON.stringify({ ...defaults[kind].args, ...overrides.args }), dependsOn, overrides.priority ?? defaults[kind].priority, 'queued', now, now);
  return id;
}
export function latestJob(db: Database, mediaId: string, kind: JobKind) {
  return db.prepare('SELECT * FROM jobs WHERE media_id = ? AND kind = ? ORDER BY rowid DESC LIMIT 1').get(mediaId, kind) as JobRow | undefined;
}

export function createChain(db: Database, now: number, media: { id: string; kind: string; name: string }) {
  if (media.kind === 'prproj') return [enqueue(db, now, 'prproj_parse', media.id, null)];
  if (media.kind === 'font') return [enqueue(db, now, 'font_probe', media.id, null)];
  const probe = enqueue(db, now, 'probe', media.id, null);
  if (media.kind === 'audio') {
    const analysis = [enqueue(db, now, 'music_analyze', media.id, probe), enqueue(db, now, 'peaks', media.id, probe)];
    return [probe, ...analysis, ...(/\.(wav|flac)$/i.test(media.name) ? [enqueue(db, now, 'audio_proxy', media.id, probe)] : [])];
  }
  if (media.kind !== 'video') return [probe];
  const thumbs = enqueue(db, now, 'thumbs', media.id, probe); const proxy = enqueue(db, now, 'proxy', media.id, probe);
  return [probe, thumbs, proxy, enqueue(db, now, 'scene_detect', media.id, proxy)];
}

export function settleMedia(db: Database, mediaId: string | null) {
  const media = mediaId ? db.prepare('SELECT kind, status FROM media WHERE id = ?').get(mediaId) as { kind: string; status: string } | undefined : undefined;
  if (!media || media.status !== 'transcoding') return;
  const states = settledBy[media.kind].map((kind) => latestJob(db, mediaId!, kind)?.status);
  const next = states.includes('failed') ? 'failed' : states.every((state) => state === 'done') ? 'ready' : null;
  if (next) db.prepare('UPDATE media SET status = ? WHERE id = ?').run(next, mediaId);
}

export function requeueStale(db: Database, now: number) {
  return db.prepare("UPDATE jobs SET status = 'queued', worker_id = NULL, heartbeat_at = NULL, progress = 0, updated_at = ? WHERE status = 'running' AND heartbeat_at < ? RETURNING id").all(now, now - STALE_MS) as { id: string }[];
}

export function claimNext(db: Database, now: number, workerId: string, kinds: JobKind[]) {
  const last = db.prepare("SELECT kind FROM jobs WHERE status != 'queued' ORDER BY updated_at DESC, rowid DESC LIMIT 1").get() as { kind: JobKind } | undefined;
  const renderFirst = last?.kind === 'render' ? 0 : 1;
  const next = db.prepare(`SELECT j.id FROM jobs j LEFT JOIN jobs d ON d.id = j.depends_on LEFT JOIN media m ON m.id = j.media_id
    WHERE j.status = 'queued' AND (j.depends_on IS NULL OR d.status = 'done') AND j.kind IN (SELECT value FROM json_each(?))
      AND (j.kind != 'render' OR NOT EXISTS (SELECT 1 FROM jobs busy WHERE busy.kind = 'render' AND busy.status = 'running'))
    ORDER BY (j.kind = 'render') = ? DESC, EXISTS (SELECT 1 FROM jobs done WHERE done.media_id = j.media_id AND done.status = 'done') DESC,
      json_extract(m.probe, '$.duration') IS NULL, json_extract(m.probe, '$.duration'), m.size, m.rowid, j.media_id, j.priority, j.rowid LIMIT 1`).get(JSON.stringify(kinds), renderFirst) as { id: string } | undefined;
  if (!next) return undefined;
  db.prepare("UPDATE jobs SET status = 'running', worker_id = ?, heartbeat_at = ?, progress = 0, updated_at = ? WHERE id = ?").run(workerId, now, now, next.id);
  return findJob(db, next.id)!;
}

export function ownedJob(db: Database, id: string, workerId: string) {
  const job = findJob(db, id);
  return job && job.status === 'running' && job.worker_id === workerId ? job : undefined;
}

export function failChain(db: Database, now: number, id: string, error: string) {
  db.prepare("UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(error, now, id);
  return db.prepare(`WITH RECURSIVE chain(id) AS (SELECT id FROM jobs WHERE depends_on = ? UNION SELECT j.id FROM jobs j JOIN chain c ON j.depends_on = c.id)
    UPDATE jobs SET status = 'failed', error = '선행 작업 실패', updated_at = ? WHERE id IN (SELECT id FROM chain) AND status IN ('queued', 'running') RETURNING id`).all(id, now) as { id: string }[];
}
