import type { EditDoc } from '@tempest/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { readers, transaction, writers, type Services } from './context.js';
import { findProject, loadDoc } from './doc-store.js';
import { enqueue, notifyJob } from './jobs-queue.js';
import { canSeeProject } from './visibility.js';

const LINK_TTL_SEC = 7 * 24 * 60 * 60;
type MediaRow = { id: string; name: string; kind: string; status: string; probe: string | null };
type RenderRow = { job_id: string; project_id: string; output: string; version: number; key: string; result: string | null; created_at: number; status: string; progress: number; error: string | null };

function usedMedia(doc: EditDoc) {
  const ids = new Set<string>();
  for (const cut of doc.cuts) {
    ids.add(cut.media);
    if (cut.layout?.bg.media) ids.add(cut.layout.bg.media);
    for (const panel of cut.layout?.panels ?? []) if (panel.media) ids.add(panel.media);
  }
  for (const clip of doc.audio.clips) ids.add(clip.media);
  return [...ids];
}
const summary = (result: Record<string, unknown> | null) => result && { duration: result.duration, frames: result.frames, w: result.w, h: result.h, lufs: result.lufs, peak_dbtp: result.peak_dbtp, size: result.size };
const renderView = (row: RenderRow) => ({ job_id: row.job_id, output: row.output, version: row.version, key: row.key, status: row.status, progress: row.progress, error: row.error, created_at: new Date(row.created_at).toISOString() });
const selectRenders = 'SELECT r.*, j.status, j.progress, j.error FROM renders r JOIN jobs j ON j.id = r.job_id';

export function registerRenders(app: FastifyInstance, services: Services) {
  const { db, store, now } = services;
  app.post<{ Params: { id: string } }>('/api/projects/:id/render', { config: writers }, async (request, reply) => {
    const body = z.object({ outputs: z.array(z.string().min(1)).min(1) }).parse(request.body);
    const project = findProject(db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Not found' });
    const { version, doc } = loadDoc(db, project);
    const outputs = body.outputs.map((name) => doc.outputs.find((output) => output.name === name));
    const unknown = body.outputs.filter((_, index) => !outputs[index]);
    if (unknown.length) return reply.code(404).send({ error: 'Output not found', outputs: unknown });
    const rows = usedMedia(doc).map((id) => ({ id, row: db.prepare('SELECT id, name, kind, status, probe FROM media WHERE id = ?').get(id) as MediaRow | undefined }));
    const notReady = rows.filter(({ row }) => row?.status !== 'ready').map(({ id, row }) => ({ id, name: row?.name ?? null, status: row?.status ?? null }));
    if (notReady.length) return reply.code(409).send({ error: 'Media not ready', media: notReady });
    const media = Object.fromEntries(rows.map(({ row }) => [row!.id, { name: row!.name, kind: row!.kind, probe: row!.probe ? JSON.parse(row!.probe) : null }]));
    const jobs = transaction(db, () => outputs.map((output) => {
      const { name, lang, w, h, preset } = output!; const key = `render/${project.id}/${name}__v${version}.mp4`;
      const id = enqueue(db, now(), 'render', null, null, { projectId: project.id, args: { output: { name, lang, w, h, preset }, version, key, doc, media } });
      db.prepare('INSERT INTO renders (job_id, project_id, output, version, key, result, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)').run(id, project.id, name, version, key, now());
      return { id, output: name, version };
    }));
    for (const job of jobs) notifyJob(services, job.id);
    return { jobs };
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id/renders', { config: readers }, async (request, reply) => {
    if (!findProject(db, request.params.id) || !canSeeProject(db, request.principal!, request.params.id)) return reply.code(404).send({ error: 'Not found' });
    const rows = db.prepare(`${selectRenders} WHERE r.project_id = ? ORDER BY r.output, r.created_at DESC, j.rowid DESC`).all(request.params.id) as RenderRow[];
    return { renders: rows.map((row) => ({ ...renderView(row), result: summary(row.result ? JSON.parse(row.result) : null) })) };
  });

  app.get<{ Params: { job_id: string } }>('/api/renders/:job_id', { config: readers }, async (request, reply) => {
    const row = db.prepare(`${selectRenders} WHERE r.job_id = ?`).get(request.params.job_id) as RenderRow | undefined;
    if (!row || !canSeeProject(db, request.principal!, row.project_id)) return reply.code(404).send({ error: 'Not found' });
    if (!row.result) return reply.code(409).send({ ...renderView(row), error: 'Render has no result yet' });
    const result = JSON.parse(row.result) as { key: string };
    const expires_at = new Date(Date.now() + LINK_TTL_SEC * 1000).toISOString();
    return { ...renderView(row), result, url: await store.getUrl(result.key, LINK_TTL_SEC), expires_at };
  });
}
