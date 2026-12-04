import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import { HttpError, readers, type Services } from './context.js';
import { operation, type Outcome } from './operation.js';
import { visibleMedia } from './visibility.js';

const execute = promisify(execFile);
const CELL_PX = 480;
type Proxy = { key: string; fps_num: number; fps_den: number; frames: number };
type ProxyMedia = { id: string; project_id: string; uploaded_by: string; proxy: string | null };

const id = z.string().min(1);
const frame = z.number().int().min(0);
const range = (count: number) => z.object({ media_id: id, from_frame: frame, to_frame: frame, count: z.number().int().min(1).max(48).default(count) })
  .refine((input) => input.from_frame <= input.to_frame, { message: 'from_frame must not follow to_frame' });

function proxyOf({ db }: Services, principal: Principal, mediaId: string) {
  const media = visibleMedia<ProxyMedia>(db, principal, mediaId);
  if (!media) throw new HttpError(404, { error: 'Not found' });
  if (!media.proxy) throw new HttpError(409, { error: 'Media has no proxy' });
  return JSON.parse(media.proxy) as Proxy;
}
const spread = (from: number, to: number, count: number) => (count === 1 ? [from] : Array.from({ length: count }, (_, i) => from + Math.round((i * (to - from)) / (count - 1))));
const seekBefore = (n: number, proxy: Proxy) => (n === 0 ? [] : ['-ss', (((n - 0.5) * proxy.fps_den) / proxy.fps_num).toFixed(6)]);

async function ffmpeg(args: string[]) {
  try { await execute('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args]); } catch (error) {
    throw new HttpError(500, { error: 'ffmpeg failed', detail: String((error as { stderr?: string }).stderr ?? error).slice(-500) });
  }
}

async function draw(services: Services, principal: Principal, mediaId: string, frames: number[], columns: number): Promise<Outcome> {
  const proxy = proxyOf(services, principal, mediaId);
  if (frames.some((n) => n >= proxy.frames)) throw new HttpError(400, { error: 'Frame outside the proxy', frames: proxy.frames });
  const source = await services.store.readLocation(proxy.key);
  const dir = await mkdtemp(join(tmpdir(), 'tempest-frames-'));
  const cell = (index: number) => join(dir, `f${String(index).padStart(3, '0')}.png`);
  try {
    await Promise.all(frames.map((n, index) => ffmpeg([...seekBefore(n, proxy), '-i', source, '-frames:v', '1', '-vf', `scale=${CELL_PX}:${CELL_PX}:force_original_aspect_ratio=decrease`, cell(index)])));
    if (frames.length === 1) return { status: 200, body: await readFile(cell(0)), type: 'image/png' };
    const across = Math.min(columns, frames.length); const output = join(dir, 'tiled.png');
    await ffmpeg(['-i', join(dir, 'f%03d.png'), '-vf', `tile=${across}x${Math.ceil(frames.length / across)}`, '-frames:v', '1', output]);
    return { status: 200, body: await readFile(output), type: 'image/png' };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export const frameOperations = [
  operation({
    tool: { name: 'media_frame', description: '미디어 프록시의 한 프레임을 PNG로 돌려준다. 프레임 번호는 PTS 표 순서다.' },
    roles: readers.roles, input: z.object({ media_id: id, frame }),
    run: (services, principal, input) => draw(services, principal, input.media_id, [input.frame], 1),
  }),
  operation({
    tool: { name: 'media_sheet', description: '프레임 구간에서 고르게 뽑은 count장(기본 12)을 4열 격자 PNG 한 장으로 돌려준다.' },
    roles: readers.roles, input: range(12),
    run: (services, principal, input) => draw(services, principal, input.media_id, spread(input.from_frame, input.to_frame, input.count), 4),
  }),
  operation({
    tool: { name: 'media_strip', description: '프레임 구간에서 고르게 뽑은 count장(기본 8)을 한 줄 PNG로 돌려준다.' },
    roles: readers.roles, input: range(8),
    run: (services, principal, input) => draw(services, principal, input.media_id, spread(input.from_frame, input.to_frame, input.count), input.count),
  }),
];
