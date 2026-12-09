import { randomUUID } from 'node:crypto';
import type { JobKind, JobResult } from '@tempest/contracts';
import type { Database } from '../db.js';
import { enqueue, latestJob, type JobRow } from './jobs-queue.js';
import { enqueueSceneClip, findScene, frameRange, newScene, sourceTiming, writeScene } from './scene-store.js';

type Handler<K extends JobKind> = (db: Database, now: number, job: JobRow, result: JobResult<K>) => void | { stored: object };
const media = (db: Database, column: string, value: string | null, id: string | null) => db.prepare(`UPDATE media SET ${column} = ? WHERE id = ?`).run(value, id);

const handlers: { [K in JobKind]: Handler<K> } = {
  probe: (db, now, job, result) => {
    media(db, 'probe', JSON.stringify(result), job.media_id); media(db, 'pts_table_key', result.pts_key ?? null, job.media_id);
    const kind = (db.prepare('SELECT kind FROM media WHERE id = ?').get(job.media_id) as { kind: string } | undefined)?.kind;
    if (kind === 'video' && result.has_audio && (latestJob(db, job.media_id!, 'audio_proxy')?.status ?? 'failed') === 'failed') enqueue(db, now, 'audio_proxy', job.media_id, null);
  },
  font_probe: (db, _now, job, result) => { media(db, 'probe', JSON.stringify(result), job.media_id); },
  thumbs: (db, _now, job, result) => { media(db, 'thumbs_prefix', result.prefix, job.media_id); media(db, 'thumbs', JSON.stringify(result), job.media_id); },
  music_analyze: (db, _now, job, result) => { media(db, 'music', JSON.stringify(result), job.media_id); },
  proxy: (db, _now, job, result) => { media(db, 'proxy', JSON.stringify(result), job.media_id); },
  audio_proxy: (db, _now, job, result) => { media(db, 'audio_proxy_key', result.key, job.media_id); },
  scene_detect: (db, now, job, result) => {
    const timing = sourceTiming(db, job.media_id!);
    if (!timing) throw new Error('scene_detect needs a proxy with fps');
    const detector = (JSON.parse(job.args) as { detector?: string }).detector ?? null;
    const scenes = result.scenes.length === 0 && timing.frames > 0 ? [{ in_frame: 0, out_frame: timing.frames }] : result.scenes;
    db.prepare('DELETE FROM scenes WHERE media_id = ?').run(job.media_id);
    scenes.forEach((scene, index) => {
      const created = newScene(job.media_id!, `s_${randomUUID()}`, { ...frameRange(timing.fps, scene.in_frame, scene.out_frame), label: null, tags: [] }, 'detector', detector);
      writeScene(db, created); enqueueSceneClip(db, now, created, index === 0 ? 4 : 5);
    });
  },
  render: (db, _now, job, result) => { db.prepare('UPDATE renders SET result = ? WHERE job_id = ?').run(JSON.stringify(result), job.id); },
  prproj_parse: (db, now, job, result) => {
    db.prepare('INSERT INTO prproj_parses (media_id, result, parsed_at) VALUES (?, ?, ?) ON CONFLICT(media_id) DO UPDATE SET result = excluded.result, parsed_at = excluded.parsed_at').run(job.media_id, JSON.stringify(result), now);
  },
  peaks: (db, now, job, result) => {
    db.prepare('INSERT INTO media_peaks (media_id, job_id, interval, peaks, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(media_id) DO UPDATE SET job_id = excluded.job_id, interval = excluded.interval, peaks = excluded.peaks, created_at = excluded.created_at')
      .run(job.media_id, job.id, result.interval, JSON.stringify(result.peaks), now);
    return { stored: { interval: result.interval, count: result.peaks.length } };
  },
  scene_clip: (db, _now, job, result) => {
    const args = JSON.parse(job.args) as { scene_id: string; scene_rev?: number };
    const scene = findScene(db, args.scene_id);
    if (!scene || (args.scene_rev !== undefined && scene.rev !== args.scene_rev)) return;
    db.prepare('UPDATE scenes SET clip_key = ?, thumb_key = ? WHERE id = ?').run(result.key, result.thumb_key, scene.id);
  },
};

export function applyJobResult(db: Database, now: number, job: JobRow, result: unknown) {
  const summary = (handlers[job.kind] as Handler<JobKind>)(db, now, job, result as JobResult<JobKind>);
  return summary ? summary.stored : result;
}
