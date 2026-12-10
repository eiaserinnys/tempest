import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { textSlot, type EditDoc } from '@tempest/contracts';
import { slateImages, titleImages, usedRanges, writeSrt, writeXmeml, type FontMetrics, type XmemlSource } from '@tempest/edit-doc';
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
import { audioChannels, estimatedSize, mediaToolsAvailable, usedSpans, worthCutting } from './premiere-trim.js';
import { streamTrimmed } from './premiere-trimmed.js';
import { bakeSlates } from './slate-image.js';
import { bakeTitles } from './title-image.js';
import { canSeeMedia } from './visibility.js';

type Reason = 'missing' | 'forbidden' | 'not_ready' | 'not_probed';
type Blocked = { id: string; reason: Reason };
type Probe = { duration: number | null; width: number | null; height: number | null; fps_num: number | null; fps_den: number | null; has_audio: boolean; sample_rate: number | null; audio_channels?: number | null };
type MediaRow = UsedRow & { probe: string | null; pts_table_key: string | null };
const MODES = ['full', 'trimmed', 'xml'] as const;
type Mode = (typeof MODES)[number];
export type ZipStore = { compress: false; mtime: Date };

const MAX_NAME = 80;
const PROBES_AT_ONCE = 4;
const reservedDevice = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
export function windowsSafe(name: string, fallback = 'file') {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  const safe = [...cleaned].slice(0, MAX_NAME).join('') || fallback;
  return reservedDevice.test(safe) ? `_${safe}` : safe;
}

const sourceOf = (row: MediaRow, name: string): XmemlSource => {
  const probe = (row.probe ? JSON.parse(row.probe) : {}) as Partial<Probe>;
  return { kind: row.kind, name, duration: probe.duration ?? null, width: probe.width ?? null, height: probe.height ?? null, fps_num: probe.fps_num ?? null, fps_den: probe.fps_den ?? null, has_audio: probe.has_audio ?? false, sample_rate: probe.sample_rate ?? null, audio_channels: probe.audio_channels ?? null };
};

async function plan(services: Services, principal: Principal, projectId: string) {
  const { db } = services;
  const project = readableProject(db, principal, projectId);
  const { doc } = loadDoc(db, project);
  const find = db.prepare('SELECT * FROM media WHERE id = ?');
  const blocked: Blocked[] = []; const usable: MediaRow[] = [];
  for (const id of usedMediaIds(doc, false)) {
    const row = find.get(id) as MediaRow | undefined;
    const reason: Reason | null = !row ? 'missing' : !canSeeMedia(db, principal, row) ? 'forbidden' : row.status === 'uploading' ? 'not_ready' : !row.probe && ['video', 'audio'].includes(row.kind) ? 'not_probed' : null;
    if (reason) blocked.push({ id, reason }); else usable.push(row!);
  }
  const images = slateImages(doc);
  const titles = titleImages(doc);
  const empty = doc.cuts.length === 0 && doc.audio.clips.length === 0;
  const ranges = blocked.length || empty ? {} : usedRanges(doc, Object.fromEntries(usable.map((row) => [row.id, sourceOf(row, row.name)])));
  return { project, doc, usable, blocked, images, titles, empty, ranges, size: usable.reduce((sum, row) => sum + row.size, 0) };
}

function trimmedSize(exported: Awaited<ReturnType<typeof plan>>) {
  return exported.usable.reduce((sum, row) => {
    const duration = row.probe ? (JSON.parse(row.probe) as Partial<Probe>).duration : null;
    const spans = row.kind === 'video' && row.pts_table_key && duration ? usedSpans(exported.ranges[row.id] ?? [], duration) : [];
    return sum + (duration && worthCutting(spans, duration) ? estimatedSize(row.size, spans, duration) : row.size);
  }, 0);
}

const summaryOperation = operation({
  route: { method: 'GET', url: '/api/projects/:project_id/premiere_export' }, roles: readers.roles, input: z.object({ project_id: z.string().min(1) }),
  run: async (services, principal, input) => {
    const exported = await plan(services, principal, input.project_id);
    return ok({ sources: exported.usable.length, size: exported.size, trimmed_size: trimmedSize(exported), slates: exported.images.length, empty: exported.empty, blocked: exported.blocked });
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

async function fillAudioChannels(services: Services, rows: MediaRow[]) {
  const save = services.db.prepare("UPDATE media SET probe = json_set(probe, '$.audio_channels', ?) WHERE id = ?");
  const waiting = rows.flatMap((row) => {
    const probe = (row.probe ? JSON.parse(row.probe) : {}) as Partial<Probe>;
    return probe.has_audio && probe.audio_channels == null ? [{ row, probe }] : [];
  });
  const measure = async () => {
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      const channels = await services.store.readLocation(next.row.storage_key).then(audioChannels).catch(() => null);
      if (channels === null) continue;
      save.run(channels, next.row.id);
      next.row.probe = JSON.stringify({ ...next.probe, audio_channels: channels });
    }
  };
  await Promise.all(Array.from({ length: PROBES_AT_ONCE }, measure));
}

type EndWithSize = (options: object, done: (size: number) => void) => void;
const finalSize = (zip: ZipFile) => new Promise<number>((resolve) => (zip.end as unknown as EndWithSize).call(zip, {}, resolve));

async function prepare(services: Services, principal: Principal, projectId: string) {
  const exported = await plan(services, principal, projectId);
  const { project, doc, usable, blocked, images, titles, empty, ranges } = exported;
  if (blocked.length) throw new HttpError(blocked.some((item) => item.reason === 'forbidden') ? 403 : 409, { error: blocked.some((item) => item.reason === 'forbidden') ? 'Forbidden' : 'Media not ready', blocked });
  if (empty) throw new HttpError(409, { error: 'Nothing to export' });
  await fillAudioChannels(services, usable);
  const root = windowsSafe(project.title, 'project');
  const names = numbered(usable.map((row) => windowsSafe(row.name)), [...images, ...titles].map((image) => image.file));
  const sources = Object.fromEntries(usable.map((row, index) => [row.id, sourceOf(row, names[index])]));
  const [slates, pictures] = await Promise.all([bakeSlates(services, project.id, doc, images), bakeTitles(services, project.id, doc, titles)]);
  return { project, doc, usable, root, names, sources, ranges, pictures: [...slates, ...pictures], fonts: fontMetrics(services, project.id, doc) };
}
export type Prepared = Awaited<ReturnType<typeof prepare>>;

function startZip(services: Services, prepared: Prepared, leading?: string) {
  const { doc, root, pictures } = prepared;
  const zip = new ZipFile(); const store: ZipStore = { compress: false, mtime: new Date(services.now()) };
  if (leading !== undefined) zip.addBuffer(Buffer.from(leading, 'utf8'), `${root}/${root}.xml`, store);
  for (const [lang, cues] of Object.entries(doc.texts)) {
    if (cues.length) zip.addBuffer(Buffer.from(writeSrt(cues, doc.sequence.fps), 'utf8'), `${root}/subtitles/${windowsSafe(lang, 'lang')}.srt`, store);
  }
  for (const [file, data] of pictures) zip.addBuffer(data, `${root}/media/${file}`, store);
  return { zip, store };
}

async function buildZip(services: Services, prepared: Prepared, withSources: boolean) {
  const { project, doc, usable, root, names, sources, fonts } = prepared;
  const { zip, store } = startZip(services, prepared, writeXmeml(doc, { name: project.title, sources, fonts }));
  if (withSources) {
    usable.forEach((row, index) => zip.addReadStreamLazy(`${root}/media/${names[index]}`, { ...store, size: row.size }, (done) => {
      openObject(services.store, row.storage_key).then((stream) => done(null, stream), (error) => done(error, undefined as never));
    }));
  }
  return { zip, size: await finalSize(zip) };
}

const ZIP_SUFFIX: Record<Mode, string> = { full: '', trimmed: ' (쓴 부분)', xml: ' (XML)' };
const header = (root: string, mode: Mode) => ({ 'content-type': 'application/zip', 'content-disposition': attachment(`${root}${ZIP_SUFFIX[mode]}.zip`), 'cache-control': 'no-store', 'x-accel-buffering': 'no' });

export function registerPremiereExport(app: FastifyInstance, services: Services) {
  app.get<{ Params: { project_id: string }; Querystring: { mode?: string } }>('/api/projects/:project_id/premiere_export.zip', { config: readers }, async (request, reply) => {
    const parsed = z.enum(MODES).default('full').safeParse(request.query.mode);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid mode' });
    const mode = parsed.data;
    let prepared: Prepared; let built: Awaited<ReturnType<typeof buildZip>> | undefined;
    try {
      if (mode === 'trimmed' && !(await mediaToolsAvailable())) throw new HttpError(500, { error: 'ffmpeg unavailable' });
      prepared = await prepare(services, request.principal!, request.params.project_id);
      if (mode !== 'trimmed') built = await buildZip(services, prepared, mode === 'full');
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.status).send(error.body);
      throw error;
    }
    reply.hijack();
    if (built) {
      reply.raw.writeHead(200, { ...header(prepared.root, mode), 'content-length': String(built.size) });
      await pipeline(built.zip.outputStream as Readable, reply.raw).catch(() => reply.raw.destroy());
      return;
    }
    const { zip, store } = startZip(services, prepared);
    const stop = new AbortController();
    reply.raw.once('close', () => { if (!reply.raw.writableFinished) stop.abort(); });
    reply.raw.writeHead(200, header(prepared.root, mode)); reply.raw.flushHeaders();
    const producing = streamTrimmed(services, prepared, zip, store, stop.signal);
    await pipeline(zip.outputStream as Readable, reply.raw).catch(() => reply.raw.destroy());
    await producing;
  });
}
