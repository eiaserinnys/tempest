import { randomUUID } from 'node:crypto';
import type { JobKind, JobResult } from '@tempest/contracts';
import type { Database } from '../db.js';
import type { JobRow } from './jobs-queue.js';
import { enqueueSceneClip, findScene, newScene, writeScene } from './scene-store.js';

type Handler<K extends JobKind> = (db: Database, now: number, job: JobRow, result: JobResult<K>) => void;
const media = (db: Database, column: string, value: string | null, id: string | null) => db.prepare(`UPDATE media SET ${column} = ? WHERE id = ?`).run(value, id);

const handlers: { [K in JobKind]: Handler<K> } = {
  probe: (db, _now, job, result) => { media(db, 'probe', JSON.stringify(result), job.media_id); media(db, 'pts_table_key', result.pts_key ?? null, job.media_id); },
  font_probe: (db, _now, job, result) => { media(db, 'probe', JSON.stringify(result), job.media_id); },
  thumbs: (db, _now, job, result) => { media(db, 'thumbs_prefix', result.prefix, job.media_id); media(db, 'thumbs', JSON.stringify(result), job.media_id); },
  music_analyze: (db, _now, job, result) => { media(db, 'music', JSON.stringify(result), job.media_id); },
  proxy: (db, _now, job, result) => { media(db, 'proxy', JSON.stringify(result), job.media_id); },
  scene_detect: (db, now, job, result) => {
    const row = db.prepare('SELECT proxy, probe FROM media WHERE id = ?').get(job.media_id) as { proxy: string | null; probe: string | null };
    const source = JSON.parse(row.proxy ?? row.probe ?? '{}') as { fps_num?: number; fps_den?: number; frames?: number | null; duration?: number | null };
    if (!source.fps_num || !source.fps_den) throw new Error('scene_detect needs a proxy with fps');
    const { fps_num: num, fps_den: den } = source; const detector = (JSON.parse(job.args) as { detector?: string }).detector ?? null;
    const total = source.frames ?? Math.round((source.duration ?? 0) * num / den);
    const scenes = result.scenes.length === 0 && total > 0 ? [{ in_frame: 0, out_frame: total }] : result.scenes;
    db.prepare('DELETE FROM scenes WHERE media_id = ?').run(job.media_id);
    scenes.forEach((scene, index) => {
      const created = newScene(job.media_id!, `s_${randomUUID()}`, { in_t: { num: scene.in_frame * den, den: num }, out_t: { num: scene.out_frame * den, den: num }, label: null, tags: [] }, 'detector', detector);
      writeScene(db, created); enqueueSceneClip(db, now, created, index === 0 ? 4 : 5);
    });
  },
  render: (db, _now, job, result) => { db.prepare('UPDATE renders SET result = ? WHERE job_id = ?').run(JSON.stringify(result), job.id); },
  prproj_parse: (db, now, job, result) => {
    db.prepare('INSERT INTO prproj_parses (media_id, result, parsed_at) VALUES (?, ?, ?) ON CONFLICT(media_id) DO UPDATE SET result = excluded.result, parsed_at = excluded.parsed_at').run(job.media_id, JSON.stringify(result), now);
  },
  scene_clip: (db, _now, job, result) => {
    const scene = findScene(db, (JSON.parse(job.args) as { scene_id: string }).scene_id);
    if (scene) db.prepare('UPDATE scenes SET clip_key = ?, thumb_key = ? WHERE id = ?').run(result.key, result.thumb_key, scene.id);
  },
};

export function applyJobResult(db: Database, now: number, job: JobRow, result: unknown) {
  (handlers[job.kind] as Handler<JobKind>)(db, now, job, result as JobResult<JobKind>);
}
