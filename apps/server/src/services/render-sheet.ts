import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EditDoc, JobResult } from '@tempest/contracts';
import { docEnd } from '@tempest/edit-doc';
import { z } from 'zod';
import type { Database } from '../db.js';
import { readers } from './context.js';
import { extract, fit, tile } from './frames.js';
import { operation, type Outcome } from './operation.js';
import { finishedRender } from './renders.js';

const SEAM_OFFSETS = [-0.2, -0.1, 0, 0.1, 0.2];
const SEAMS_PER_PAGE = 6;
const BEATS_PER_PAGE = 16;
const SAME_TIME_SEC = 0.05;
const SETTLE_SEC = 0.3;
const MID_GAP_SEC = 0.5;
const EVEN_BEATS = 5;
const SEAM_PX = 384;
const BEAT_PX = 480;
const PHONE_WIDTH = 360;
const SHEET_MAX_PX = 2600;
const PARALLEL_FFMPEG = 4;
const ROUNDING = 1e-6;

type Beat = { time: number; markers: string[] };
type Cell = { cell: number; time: number; frame: number; cut_ids: string[]; marker_ids: string[]; renderFrame: number };
type Sheet = { kind: 'seams' | 'beats' | 'phone'; filter: string; columns: number; cells: Cell[] };

const firstFrameAt = (time: number, fps: number) => Math.ceil(time * fps - ROUNDING);

function seamTimes(doc: EditDoc, end: number, fps: number) {
  const edges = doc.cuts.flatMap((cut) => [{ frame: cut.seq_in, starts: true }, { frame: cut.seq_out, starts: false }])
    .filter((edge) => edge.frame > 0 && edge.frame < end)
    .sort((a, b) => a.frame - b.frame);
  const groups: (typeof edges)[] = [];
  for (const edge of edges) {
    const group = groups.at(-1);
    if (group && (edge.frame - group[0].frame) / fps < SAME_TIME_SEC) group.push(edge);
    else groups.push([edge]);
  }
  return groups.map((group) => (group.find((edge) => edge.starts) ?? group[0]).frame / fps);
}

function cutBeats(doc: EditDoc, fps: number): Beat[] {
  return doc.cuts.flatMap((cut) => {
    const start = cut.seq_in / fps; const middle = (cut.seq_in + cut.seq_out) / 2 / fps;
    const settled = Math.min(start + SETTLE_SEC, middle);
    return (middle - settled >= MID_GAP_SEC - ROUNDING ? [settled, middle] : [settled]).map((time) => ({ time, markers: [] }));
  });
}

function beatTimes(doc: EditDoc, end: number, fps: number) {
  const even = Array.from({ length: EVEN_BEATS }, (_, index) => ({ time: Math.round((index * (end - 1)) / (EVEN_BEATS - 1)) / fps, markers: [] }));
  const all = [...(doc.cuts.length < 2 ? even : cutBeats(doc, fps)), ...doc.markers.list.map((marker) => ({ time: marker.frame / fps, markers: [marker.id] }))]
    .sort((a, b) => a.time - b.time);
  const merged: Beat[] = [];
  for (const beat of all) {
    const same = merged.at(-1);
    if (same && beat.time - same.time < SAME_TIME_SEC) same.markers.push(...beat.markers);
    else merged.push({ time: beat.time, markers: [...beat.markers] });
  }
  return merged;
}

function plan(doc: EditDoc, render: JobResult<'render'>, page: number) {
  const fps = doc.sequence.fps.num / doc.sequence.fps.den; const renderFps = render.fps_num / render.fps_den;
  const end = docEnd(doc); const lastTime = Math.max(0, end - 1) / fps;
  const cell = ({ time, markers }: Beat, index: number): Cell => {
    const inside = Math.min(Math.max(time, 0), lastTime); const frame = firstFrameAt(inside, fps);
    return {
      cell: index + 1, time: Math.round(inside * 1000) / 1000, frame,
      cut_ids: doc.cuts.filter((cut) => cut.seq_in <= frame && frame < cut.seq_out).map((cut) => cut.id), marker_ids: markers,
      renderFrame: Math.min(firstFrameAt(inside, renderFps), render.frames - 1),
    };
  };
  const pageOf = <T>(items: T[], size: number) => items.slice((page - 1) * size, page * size);
  const seams = seamTimes(doc, end, fps); const beats = beatTimes(doc, end, fps);
  const seamCells = pageOf(seams, SEAMS_PER_PAGE).flatMap((seam) => SEAM_OFFSETS.map((offset) => ({ time: seam + offset, markers: [] }))).map(cell);
  const beatCells = pageOf(beats, BEATS_PER_PAGE).map(cell);
  const count = beatCells.length;
  const sheets: Sheet[] = [
    { kind: 'seams', filter: fit(SEAM_PX), columns: SEAM_OFFSETS.length, cells: seamCells },
    { kind: 'beats', filter: fit(BEAT_PX), columns: count <= 3 ? count : count <= 9 ? 3 : 4, cells: beatCells },
    { kind: 'phone', filter: `scale=${PHONE_WIDTH}:-2`, columns: Math.min(4, count), cells: beatCells },
  ];
  return { pages: Math.max(1, Math.ceil(seams.length / SEAMS_PER_PAGE), Math.ceil(beats.length / BEATS_PER_PAGE)), sheets: sheets.filter((sheet) => sheet.cells.length > 0) };
}

async function inPool<T>(items: T[], work: (item: T) => Promise<void>) {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      try { await work(item); } catch (error) { queue.length = 0; throw error; }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_FFMPEG }, worker));
}

async function draw(source: string, render: JobResult<'render'>, sheets: Sheet[]) {
  const dir = await mkdtemp(join(tmpdir(), 'tempest-render-sheet-'));
  const file = (kind: string, index: number) => join(dir, `${kind}${String(index).padStart(3, '0')}.png`);
  const outputs = new Map<Cell, { filter: string; file: string }[]>();
  for (const { kind, filter, cells } of sheets) {
    cells.forEach((cell, index) => outputs.set(cell, [...(outputs.get(cell) ?? []), { filter, file: file(kind, index) }]));
  }
  try {
    await inPool([...outputs], ([cell, files]) => extract(source, render, cell.renderFrame, files));
    const images: { data: Buffer; mimeType: string }[] = [];
    const shrink = `scale=w='min(iw,${SHEET_MAX_PX})':h='min(ih,${SHEET_MAX_PX})':force_original_aspect_ratio=decrease`;
    for (const sheet of sheets) {
      const output = join(dir, `${sheet.kind}.jpg`);
      await tile(join(dir, `${sheet.kind}%03d.png`), sheet.cells.length, sheet.columns, output, [shrink], ['-q:v', '3']);
      images.push({ data: await readFile(output), mimeType: 'image/jpeg' });
    }
    return images;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const savedDoc = (db: Database, jobId: string) => (JSON.parse((db.prepare('SELECT args FROM jobs WHERE id = ?').get(jobId) as { args: string }).args) as { doc: EditDoc }).doc;

export const renderSheetOperations = [
  operation({
    tool: { name: 'render_sheet', description: '끝난 렌더 결과를 검토용 JPEG 셋(컷 이음새 띠, 컷과 마커의 박자 격자, 휴대폰 폭 격자)과 칸 설명 JSON으로 돌려준다. 렌더를 건 때의 편집 문서를 따른다.' },
    roles: readers.roles, input: z.object({ job_id: z.string().min(1), page: z.number().int().min(1).default(1) }),
    run: async ({ db, store }, principal, input): Promise<Outcome> => {
      const { row, result } = finishedRender(db, principal, input.job_id);
      const { pages, sheets } = plan(savedDoc(db, row.job_id), result, input.page);
      const images = await draw(await store.readLocation(result.key), result, sheets);
      const body = {
        job_id: row.job_id, output: row.output, version: row.version, page: input.page, pages,
        sheets: sheets.map(({ kind, columns, cells }) => ({ kind, columns, cells: cells.map(({ renderFrame: _, ...cell }) => cell) })),
      };
      return { status: 200, body, images };
    },
  }),
];
