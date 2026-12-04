import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { readers, writers, type Services } from './context.js';
import { enqueue, findJob, jobView, latestJob, notifyJob } from './jobs-queue.js';
import { sceneView, type SceneRow } from './scene-store.js';
import { canSeeMedia, visibleMedia } from './visibility.js';

const list = z.string().optional().transform((value) => (value ? value.split(',').map((item) => item.trim()).filter(Boolean) : []));
const searchQuery = z.object({
  category: z.string().optional(), project: z.string().optional(), tags: list, text: z.string().optional(), min_len: z.coerce.number().optional(), max_len: z.coerce.number().optional(),
  source: z.string().optional(), uploaded_by: z.string().optional(), limit: z.coerce.number().int().positive().max(5000).default(1000),
});

export function registerScenes(app: FastifyInstance, services: Services) {
  const { db, now } = services;
  app.get<{ Params: { id: string } }>('/api/media/:id/scenes', { config: readers }, async (request, reply) => {
    if (!visibleMedia(db, request.principal!, request.params.id)) return reply.code(404).send({ error: 'Not found' });
    return (db.prepare('SELECT * FROM scenes WHERE media_id = ? ORDER BY in_sec').all(request.params.id) as SceneRow[]).map(sceneView);
  });

  app.get('/api/scenes', { config: readers }, async (request) => {
    const q = searchQuery.parse(request.query); const where: string[] = []; const params: (string | number)[] = [];
    const add = (clause: string, ...values: (string | number)[]) => { where.push(clause); params.push(...values); };
    if (q.category) add('p.category_id = ?', q.category);
    if (q.project) add('m.project_id = ?', q.project);
    if (q.source) add('s.media_id = ?', q.source);
    if (q.uploaded_by) add('m.uploaded_by = ?', q.uploaded_by);
    if (q.min_len !== undefined) add('s.len_sec >= ?', q.min_len);
    if (q.max_len !== undefined) add('s.len_sec <= ?', q.max_len);
    for (const tag of q.tags) add('EXISTS (SELECT 1 FROM json_each(s.tags) WHERE value = ?)', tag);
    if (q.text) add("(s.label LIKE ? ESCAPE '\\' OR s.tags LIKE ? ESCAPE '\\')", ...Array(2).fill(`%${q.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
    const rows = db.prepare(`SELECT s.*, m.project_id AS m_project_id, m.uploaded_by AS m_uploaded_by FROM scenes s JOIN media m ON m.id = s.media_id JOIN projects p ON p.id = m.project_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.media_id, s.in_sec LIMIT ?`).all(...params, q.limit) as (SceneRow & { m_project_id: string; m_uploaded_by: string })[];
    const seen = new Map<string, boolean>();
    const visible = (row: (typeof rows)[number]) => {
      if (!seen.has(row.media_id)) seen.set(row.media_id, canSeeMedia(db, request.principal!, { id: row.media_id, project_id: row.m_project_id, uploaded_by: row.m_uploaded_by }));
      return seen.get(row.media_id)!;
    };
    return rows.filter(visible).map(sceneView);
  });

  app.post<{ Params: { id: string } }>('/api/media/:id/scene_detect', { config: writers }, async (request, reply) => {
    const body = z.object({ force: z.boolean().default(false) }).parse(request.body ?? {});
    const media = visibleMedia(db, request.principal!, request.params.id);
    if (!media) return reply.code(404).send({ error: 'Not found' });
    const kept = db.prepare("SELECT COUNT(*) AS n FROM scenes WHERE media_id = ? AND (label IS NOT NULL OR tags != '[]' OR by != 'detector')").get(media.id) as { n: number };
    if (kept.n > 0 && !body.force) return reply.code(409).send({ error: 'Media has labelled or edited scenes; send force to replace them', scenes: kept.n });
    const proxy = latestJob(db, media.id, 'proxy');
    if (!proxy) return reply.code(409).send({ error: 'Media has no proxy job' });
    const id = enqueue(db, now(), 'scene_detect', media.id, proxy.id); notifyJob(services, id);
    return reply.code(202).send({ job: jobView(db, findJob(db, id)!) });
  });
}
