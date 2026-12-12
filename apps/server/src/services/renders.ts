import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { PRESET_MAX_KBPS, renderSettings, scaledSize, type EditDoc, type JobResult } from '@tempest/contracts';
import { checkDoc, writeAss } from '@tempest/edit-doc';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import type { Database } from '../db.js';
import { HttpError, readers, transaction, writers } from './context.js';
import { findProject, loadDoc } from './doc-store.js';
import { projectFontChecker, projectFonts } from './fonts.js';
import { enqueue, notifyJob } from './jobs-queue.js';
import { ok, operation } from './operation.js';
import { canSeeProject } from './visibility.js';

const LINK_TTL_SEC = 7 * 24 * 60 * 60;
type MediaRow = { id: string; name: string; kind: string; status: string; probe: string | null };
type RenderRow = { job_id: string; project_id: string; output: string; version: number; key: string; result: string | null; created_at: number; status: string; progress: number; error: string | null; w: number; h: number; fps: string; max_bitrate_kbps: number | null };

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
const renderView = (row: RenderRow) => ({ job_id: row.job_id, output: row.output, version: row.version, key: row.key, status: row.status, progress: row.progress, error: row.error, created_at: new Date(row.created_at).toISOString(), settings: { w: row.w, h: row.h, fps: JSON.parse(row.fps), max_bitrate_kbps: row.max_bitrate_kbps } });
const selectRenders = `SELECT r.*, j.status, j.progress, j.error,
  json_extract(j.args, '$.output.w') AS w, json_extract(j.args, '$.output.h') AS h, json_extract(j.args, '$.output.max_bitrate_kbps') AS max_bitrate_kbps,
  coalesce(json_extract(j.args, '$.output.fps'), json_extract(j.args, '$.doc.sequence.out_fps'), json_extract(j.args, '$.doc.sequence.fps')) AS fps
  FROM renders r JOIN jobs j ON j.id = r.job_id`;

const id = z.string().min(1);
const notFound = () => new HttpError(404, { error: 'Not found' });

export function finishedRender(db: Database, principal: Principal, jobId: string) {
  const row = db.prepare(`${selectRenders} WHERE r.job_id = ?`).get(jobId) as RenderRow | undefined;
  if (!row || !canSeeProject(db, principal, row.project_id)) throw notFound();
  if (!row.result) throw new HttpError(409, { ...renderView(row), error: 'Render has no result yet' });
  return { row, result: JSON.parse(row.result) as JobResult<'render'> };
}

export const renderOperations = [
  operation({
    tool: { name: 'render_start', description: '편집 문서의 출력 이름들을 지금 판으로 렌더하는 작업을 건다. settings로 짧은 변 해상도(short_side, 화면비 유지), fps, 최대 비트레이트(max_bitrate_kbps)를 바꿀 수 있고 빠진 칸은 출력과 문서의 값이다. 응답의 warnings는 doc_check와 같은 경고이며 렌더를 막지 않는다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/render' }, roles: writers.roles, input: z.object({ project_id: id, outputs: z.array(z.string().min(1)).min(1), settings: renderSettings.optional() }),
    run: async (services, _principal, input) => {
      const { db, now } = services;
      const project = findProject(db, input.project_id);
      if (!project) throw notFound();
      const { version, doc } = loadDoc(db, project);
      const hasFont = await projectFontChecker(db, project.id);
      const outputs = input.outputs.map((name) => doc.outputs.find((output) => output.name === name));
      const unknown = input.outputs.filter((_, index) => !outputs[index]);
      if (unknown.length) throw new HttpError(404, { error: 'Output not found', outputs: unknown });
      const rows = usedMedia(doc).map((mediaId) => ({ id: mediaId, row: db.prepare('SELECT id, name, kind, status, probe FROM media WHERE id = ?').get(mediaId) as MediaRow | undefined }));
      const notReady = rows.filter(({ row }) => row?.status !== 'ready').map(({ id: mediaId, row }) => ({ id: mediaId, name: row?.name ?? null, status: row?.status ?? null }));
      if (notReady.length) throw new HttpError(409, { error: 'Media not ready', media: notReady });
      const media = Object.fromEntries(rows.map(({ row }) => [row!.id, { name: row!.name, kind: row!.kind, probe: row!.probe ? JSON.parse(row!.probe) : null }]));
      const fonts = projectFonts(db, project.id).map((font) => ({ id: font.id, name: font.name }));
      const jobs = transaction(db, () => outputs.map((output) => {
        const { name, lang, w, h, preset } = output!; const key = `render/${project.id}/${randomUUID()}/${name}__v${version}.mp4`;
        const { short_side, fps = doc.sequence.out_fps ?? doc.sequence.fps, max_bitrate_kbps = PRESET_MAX_KBPS[preset] } = input.settings ?? {};
        const rendered = { name, lang, ...scaledSize(w, h, short_side), preset, fps, max_bitrate_kbps };
        const jobId = enqueue(db, now(), 'render', null, null, { projectId: project.id, args: { output: rendered, version, key, doc, media, fonts, ass: writeAss(doc, lang) } });
        db.prepare('INSERT INTO renders (job_id, project_id, output, version, key, result, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)').run(jobId, project.id, name, version, key, now());
        return { id: jobId, output: name, version };
      }));
      for (const job of jobs) notifyJob(services, job.id);
      return ok({ jobs, warnings: checkDoc(doc, { hasFont }) });
    },
  }),
  operation({
    tool: { name: 'render_status', description: '프로젝트의 렌더 작업 목록과 상태, 결과 수치를 돌려준다.' },
    route: { method: 'GET', url: '/api/projects/:project_id/renders' }, roles: readers.roles, input: z.object({ project_id: id }),
    run: ({ db }, principal, input) => {
      if (!findProject(db, input.project_id) || !canSeeProject(db, principal, input.project_id)) throw notFound();
      const rows = db.prepare(`${selectRenders} WHERE r.project_id = ? ORDER BY r.output, r.created_at DESC, j.rowid DESC`).all(input.project_id) as RenderRow[];
      return ok({ renders: rows.map((row) => ({ ...renderView(row), result: summary(row.result ? JSON.parse(row.result) : null) })) });
    },
  }),
  operation({
    tool: { name: 'render_result', description: '끝난 렌더 하나의 결과 수치와 7일 서명 링크를 돌려준다.' },
    route: { method: 'GET', url: '/api/renders/:job_id' }, roles: readers.roles, input: z.object({ job_id: id }),
    run: async ({ db, store }, principal, input) => {
      const { row, result } = finishedRender(db, principal, input.job_id);
      const expires_at = new Date(Date.now() + LINK_TTL_SEC * 1000).toISOString();
      return ok({ ...renderView(row), result, url: await store.getUrl(result.key, LINK_TTL_SEC, basename(result.key)), expires_at });
    },
  }),
];
