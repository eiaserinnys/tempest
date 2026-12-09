import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { textSlot, type EditDoc } from '@tempest/contracts';
import { slateImages, titleImages, writeSrt, writeXmeml, type FontMetrics, type XmemlSource } from '@tempest/edit-doc';
import type { FastifyInstance } from 'fastify';
import { ZipFile } from 'yazl';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import { attachment } from '../store/content-type.js';
import { openObject } from '../store/open-object.js';
import { HttpError, readers, type Services } from './context.js';
import { loadDoc } from './doc-store.js';
import { findFont, projectFonts } from './fonts.js';
import { ok, operation } from './operation.js';
import { numbered, readableProject, usedMediaIds, type UsedRow } from './project-media.js';
import { bakeSlates } from './slate-image.js';
import { bakeTitles } from './title-image.js';
import { canSeeMedia } from './visibility.js';

type Reason = 'missing' | 'forbidden' | 'not_ready' | 'not_probed';
type Blocked = { id: string; reason: Reason };
type Probe = { duration: number | null; width: number | null; height: number | null; fps_num: number | null; fps_den: number | null; has_audio: boolean; sample_rate: number | null };
type MediaRow = UsedRow & { probe: string | null };

const MAX_NAME = 80;
const reservedDevice = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
export function windowsSafe(name: string, fallback = 'file') {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  const safe = [...cleaned].slice(0, MAX_NAME).join('') || fallback;
  return reservedDevice.test(safe) ? `_${safe}` : safe;
}

async function plan(services: Services, principal: Principal, projectId: string) {
  const { db } = services;
  const project = readableProject(db, principal, projectId);
  const { doc } = loadDoc(db, project);
  const find = db.prepare('SELECT * FROM media WHERE id = ?');
  const blocked: Blocked[] = []; const usable: MediaRow[] = [];
  for (const id of usedMediaIds(doc)) {
    const row = find.get(id) as MediaRow | undefined;
    const reason: Reason | null = !row ? 'missing' : !canSeeMedia(db, principal, row) ? 'forbidden' : row.status === 'uploading' ? 'not_ready' : !row.probe && ['video', 'audio'].includes(row.kind) ? 'not_probed' : null;
    if (reason) blocked.push({ id, reason }); else usable.push(row!);
  }
  const images = slateImages(doc);
  const titles = titleImages(doc);
  const empty = doc.cuts.length === 0 && doc.audio.clips.length === 0;
  return { project, doc, usable, blocked, images, titles, empty, size: usable.reduce((sum, row) => sum + row.size, 0) };
}

const summaryOperation = operation({
  route: { method: 'GET', url: '/api/projects/:project_id/premiere_export' }, roles: readers.roles, input: z.object({ project_id: z.string().min(1) }),
  run: async (services, principal, input) => {
    const { usable, blocked, images, empty, size } = await plan(services, principal, input.project_id);
    return ok({ sources: usable.length, size, slates: images.length, empty, blocked });
  },
});
export const premiereExportOperations = [summaryOperation];

function fontMetrics(services: Services, projectId: string, doc: EditDoc) {
  const fonts = projectFonts(services.db, projectId); const metrics: Record<string, FontMetrics> = {};
  for (const name of new Set([textSlot.parse({}).font, ...Object.values(doc.text_slots).map((slot) => slot.font)])) {
    const found = findFont(fonts, name); if (found) metrics[name] = found.info;
  }
  return metrics;
}

const sourceOf = (row: MediaRow, name: string): XmemlSource => {
  const probe = (row.probe ? JSON.parse(row.probe) : {}) as Partial<Probe>;
  return { kind: row.kind, name, duration: probe.duration ?? null, width: probe.width ?? null, height: probe.height ?? null, fps_num: probe.fps_num ?? null, fps_den: probe.fps_den ?? null, has_audio: probe.has_audio ?? false, sample_rate: probe.sample_rate ?? null };
};

type EndWithSize = (options: object, done: (size: number) => void) => void;
const finalSize = (zip: ZipFile) => new Promise<number>((resolve) => (zip.end as unknown as EndWithSize).call(zip, {}, resolve));

async function buildZip(services: Services, principal: Principal, projectId: string) {
  const exported = await plan(services, principal, projectId);
  const { project, doc, usable, blocked, images, titles, empty } = exported;
  if (blocked.length) throw new HttpError(blocked.some((item) => item.reason === 'forbidden') ? 403 : 409, { error: blocked.some((item) => item.reason === 'forbidden') ? 'Forbidden' : 'Media not ready', blocked });
  if (empty) throw new HttpError(409, { error: 'Nothing to export' });
  const root = windowsSafe(project.title, 'project');
  const names = numbered(usable.map((row) => windowsSafe(row.name)), [...images, ...titles].map((image) => image.file));
  const sources = Object.fromEntries(usable.map((row, index) => [row.id, sourceOf(row, names[index])]));
  const [slates, pictures] = await Promise.all([bakeSlates(services, project.id, doc, images), bakeTitles(services, project.id, doc, titles)]);
  const xml = writeXmeml(doc, { name: project.title, sources, fonts: fontMetrics(services, project.id, doc) });
  const mtime = new Date(services.now());
  const zip = new ZipFile();
  const store = { compress: false, mtime } as const;
  zip.addBuffer(Buffer.from(xml, 'utf8'), `${root}/${root}.xml`, store);
  for (const [lang, cues] of Object.entries(doc.texts)) {
    if (cues.length) zip.addBuffer(Buffer.from(writeSrt(cues, doc.sequence.fps), 'utf8'), `${root}/subtitles/${windowsSafe(lang, 'lang')}.srt`, store);
  }
  for (const [file, data] of [...slates, ...pictures]) zip.addBuffer(data, `${root}/media/${file}`, store);
  usable.forEach((row, index) => zip.addReadStreamLazy(`${root}/media/${names[index]}`, { ...store, size: row.size }, (done) => {
    openObject(services.store, row.storage_key).then((stream) => done(null, stream), (error) => done(error, undefined as never));
  }));
  return { zip, root, size: await finalSize(zip) };
}

export function registerPremiereExport(app: FastifyInstance, services: Services) {
  app.get<{ Params: { project_id: string } }>('/api/projects/:project_id/premiere_export.zip', { config: readers }, async (request, reply) => {
    let built: Awaited<ReturnType<typeof buildZip>>;
    try { built = await buildZip(services, request.principal!, request.params.project_id); } catch (error) {
      if (error instanceof HttpError) return reply.code(error.status).send(error.body);
      throw error;
    }
    reply.hijack();
    reply.raw.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(built.size), 'content-disposition': attachment(`${built.root}.zip`), 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    await pipeline(built.zip.outputStream as Readable, reply.raw).catch(() => reply.raw.destroy());
  });
}
