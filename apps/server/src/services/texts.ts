import { parseSrt, writeSrt } from '@tempest/edit-doc';
import { z } from 'zod';
import { HttpError, readers, writers } from './context.js';
import { findProject, loadDoc, newBatchId } from './doc-store.js';
import { applyBatch } from './docs.js';
import { ok, operation } from './operation.js';
import { canSeeProject } from './visibility.js';

const id = z.string().min(1);

export const textOperations = [
  operation({
    tool: { name: 'text_import_srt', description: 'SRT 글을 한 언어의 자막 큐로 가져와 묶음 하나로 적용한다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/texts/import_srt' }, roles: writers.roles,
    input: z.object({ project_id: id, lang: z.string().min(1), srt: z.string().min(1), slot: z.string().min(1).optional(), offset_frames: z.number().int().default(0), base_version: z.number().int().min(0) }),
    run: (services, principal, input) => {
      const project = findProject(services.db, input.project_id);
      if (!project) throw new HttpError(404, { error: 'Not found' });
      const cues = parseSrt(input.srt, loadDoc(services.db, project).doc.sequence.fps, input.offset_frames);
      if (!cues.length) throw new HttpError(400, { error: 'SRT has no cues' });
      const ops = cues.map((cue) => ({ op: 'text.add' as const, args: { lang: input.lang, ...cue, ...(input.slot ? { slot: input.slot } : {}) } }));
      return ok({ ...applyBatch(services, project, principal, newBatchId(), ops), cues: cues.length });
    },
  }),
  operation({
    tool: { name: 'text_export_srt', description: '한 언어의 자막 큐를 SRT 글로 돌려준다.' },
    route: { method: 'GET', url: '/api/projects/:project_id/texts/:lang/srt' }, roles: readers.roles, input: z.object({ project_id: id, lang: id }),
    run: ({ db }, principal, input) => {
      const project = findProject(db, input.project_id);
      if (!project || !canSeeProject(db, principal, project.id)) throw new HttpError(404, { error: 'Not found' });
      const { doc } = loadDoc(db, project); const cues = doc.texts[input.lang];
      if (!cues) throw new HttpError(404, { error: 'Language not found' });
      return { status: 200, body: writeSrt(cues, doc.sequence.fps), type: 'application/x-subrip; charset=utf-8' };
    },
  }),
];
