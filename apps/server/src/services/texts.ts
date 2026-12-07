import { randomUUID } from 'node:crypto';
import { defaultTextSlot, importAss, parseSrt, writeAss, writeSrt } from '@tempest/edit-doc';
import { z } from 'zod';
import { HttpError, readers, writers } from './context.js';
import { findProject, loadDoc, newBatchId } from './doc-store.js';
import { applyBatch } from './docs.js';
import { ok, operation } from './operation.js';
import { canSeeProject } from './visibility.js';

const id = z.string().min(1);

export const textOperations = [
  operation({
    tool: { name: 'text_import_ass', description: 'ASS 글을 한 언어의 자막과 스타일로 가져온다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/texts/import_ass' }, roles: writers.roles,
    input: z.object({ project_id: id, lang: id, ass: z.string().min(1), replace: z.boolean().default(false), base_version: z.number().int().min(0) }),
    run: (services, principal, input) => {
      const project = findProject(services.db, input.project_id);
      if (!project) throw new HttpError(404, { error: 'Not found' });
      const { doc } = loadDoc(services.db, project);
      let parsed: ReturnType<typeof importAss>;
      try { parsed = importAss(input.ass, doc.sequence.fps); }
      catch (error) { throw new HttpError(400, { error: `Invalid ASS: ${String(error)}` }); }
      if (!parsed.cues.length) throw new HttpError(400, { error: 'ASS has no cues' });
      if ((parsed.playRes.w && parsed.playRes.w !== doc.sequence.w) || (parsed.playRes.h && parsed.playRes.h !== doc.sequence.h)) parsed.warnings.push('ASS canvas size differs from the document canvas');
      const currentSlots = new Set((doc.texts[input.lang] ?? []).map((cue) => cue.slot));
      const otherSlots = new Set(Object.entries(doc.texts).filter(([lang]) => lang !== input.lang).flatMap(([, items]) => items.map((cue) => cue.slot)));
      for (const name of Object.keys(parsed.slots)) {
        if (doc.text_slots[name] && !(input.replace && currentSlots.has(name) && !otherSlots.has(name))) parsed.warnings.push(`ASS style ${name} was renamed to preserve an existing slot`);
      }
      if ((doc.wrap_style ?? 2) !== parsed.wrapStyle && Object.entries(doc.texts).some(([lang, items]) => lang !== input.lang && items.length)) parsed.warnings.push('ASS wrap style changed for other languages');
      const cues = parsed.cues.map((cue) => ({ ...cue, id: `t_${randomUUID()}` }));
      const ops = [{ op: 'text.import_ass' as const, args: { lang: input.lang, cues, slots: parsed.slots, replace: input.replace, wrap_style: parsed.wrapStyle } }];
      return ok({ ...applyBatch(services, project, principal, newBatchId(), ops), cues: cues.length, warnings: parsed.warnings });
    },
  }),
  operation({
    tool: { name: 'text_export_ass', description: '한 언어의 글자를 ASS 글로 돌려준다.' },
    route: { method: 'GET', url: '/api/projects/:project_id/texts/:lang/ass' }, roles: readers.roles,
    input: z.object({ project_id: id, lang: id }),
    run: ({ db }, principal, input) => {
      const project = findProject(db, input.project_id);
      if (!project || !canSeeProject(db, principal, project.id)) throw new HttpError(404, { error: 'Not found' });
      const { doc } = loadDoc(db, project);
      if (!doc.texts[input.lang]) throw new HttpError(404, { error: 'Language not found' });
      return { status: 200, body: writeAss(doc, input.lang), type: 'text/x-ssa; charset=utf-8' };
    },
  }),
  operation({
    tool: { name: 'text_import_srt', description: 'SRT 글을 한 언어의 자막 큐로 가져와 묶음 하나로 적용한다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/texts/import_srt' }, roles: writers.roles,
    input: z.object({ project_id: id, lang: z.string().min(1), srt: z.string().min(1), slot: z.string().min(1).optional(), offset_frames: z.number().int().default(0), base_version: z.number().int().min(0) }),
    run: (services, principal, input) => {
      const project = findProject(services.db, input.project_id);
      if (!project) throw new HttpError(404, { error: 'Not found' });
      const { doc } = loadDoc(services.db, project);
      const cues = parseSrt(input.srt, doc.sequence.fps, input.offset_frames);
      if (!cues.length) throw new HttpError(400, { error: 'SRT has no cues' });
      const slot = input.slot ?? 'caption';
      const missing = !doc.text_slots[slot] && (slot === 'caption' || slot === 'title');
      const ops = [
        ...(missing ? [{ op: 'slot.update' as const, args: { name: slot, style: defaultTextSlot(slot, doc.sequence) } }] : []),
        ...cues.map((cue) => ({ op: 'text.add' as const, args: { lang: input.lang, ...cue, slot } })),
      ];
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
