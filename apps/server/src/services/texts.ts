import { parseSrt, writeSrt } from '@tempest/edit-doc';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { readers, writers, type Services } from './context.js';
import { findProject, loadDoc, newBatchId } from './doc-store.js';
import { applyBatch, sendError } from './docs.js';
import { canSeeProject } from './visibility.js';

export function registerTexts(app: FastifyInstance, services: Services) {
  const { db } = services;
  app.post<{ Params: { id: string } }>('/api/projects/:id/texts/import_srt', { config: writers }, async (request, reply) => {
    const body = z.object({ lang: z.string().min(1), srt: z.string().min(1), slot: z.string().min(1).optional(), offset_frames: z.number().int().default(0), base_version: z.number().int().min(0) }).parse(request.body);
    const project = findProject(db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Not found' });
    try {
      const cues = parseSrt(body.srt, loadDoc(db, project).doc.sequence.fps, body.offset_frames);
      if (!cues.length) return reply.code(400).send({ error: 'SRT has no cues' });
      const ops = cues.map((cue) => ({ op: 'text.add' as const, args: { lang: body.lang, ...cue, ...(body.slot ? { slot: body.slot } : {}) } }));
      return { ...applyBatch(services, project, request.principal!, newBatchId(), ops), cues: cues.length };
    } catch (error) { return sendError(reply, error); }
  });

  app.get<{ Params: { id: string; lang: string } }>('/api/projects/:id/texts/:lang/srt', { config: readers }, async (request, reply) => {
    const project = findProject(db, request.params.id);
    if (!project || !canSeeProject(db, request.principal!, project.id)) return reply.code(404).send({ error: 'Not found' });
    const { doc } = loadDoc(db, project); const cues = doc.texts[request.params.lang];
    if (!cues) return reply.code(404).send({ error: 'Language not found' });
    return reply.type('application/x-subrip; charset=utf-8').send(writeSrt(cues, doc.sequence.fps));
  });
}
