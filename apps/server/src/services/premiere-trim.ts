import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Rational } from '@tempest/contracts';
import { add, compare, fromSeconds, rat, seconds, sub, type PtsTable, type SourceRange } from '@tempest/edit-doc';

const run = promisify(execFile);
const PAD = rat(5, 1);
const TAIL_SECONDS = 1;
const WHOLE_RATIO = 0.8;
const HEAD_PACKETS = 40;
const STREAM_FIELDS = 'format=start_time:stream=index,codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,sample_rate,channels,time_base,start_time';

export type Span = { start: Rational; end: Rational };
export type CutPiece = { path: string; file: string; start: Rational; end: Rational; frames: number };

export async function mediaToolsAvailable() {
  try { await Promise.all([run('ffmpeg', ['-version']), run('ffprobe', ['-version'])]); return true; } catch { return false; }
}

export function usedSpans(ranges: SourceRange[], duration: number): Span[] {
  const total = fromSeconds(duration); const zero = rat(0, 1);
  const padded = ranges.map((range) => ({ start: compare(sub(range.in, PAD), zero) < 0 ? zero : sub(range.in, PAD), end: compare(add(range.out, PAD), total) > 0 ? total : add(range.out, PAD) }))
    .filter((span) => compare(span.start, span.end) < 0).sort((a, b) => compare(a.start, b.start));
  const merged: Span[] = [];
  for (const span of padded) {
    const last = merged.at(-1);
    if (last && compare(span.start, last.end) <= 0) { if (compare(span.end, last.end) > 0) last.end = span.end; } else merged.push({ ...span });
  }
  return merged;
}

const covered = (spans: Span[]) => spans.reduce((sum, span) => sum + seconds(sub(span.end, span.start)), 0);
export const worthCutting = (spans: Span[], duration: number) => spans.length > 0 && covered(spans) < duration * WHOLE_RATIO;
export const estimatedSize = (size: number, spans: Span[], duration: number) => Math.min(size, Math.round((size * (covered(spans) + spans.length * 2)) / duration));

type Stream = { index: number; codec_type: string; codec_name: string; profile?: string; width?: number; height?: number; pix_fmt?: string; r_frame_rate?: string; sample_rate?: string; channels?: number; time_base: string; start_time?: string };
type Packet = { stream_index?: number; pts?: number; duration?: number; size?: string; flags: string };
type Probed = { format: { start_time?: string }; streams: Stream[]; packets?: Packet[] };

async function ffprobe(args: string[]): Promise<Probed> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', ...args], { maxBuffer: 1 << 28 });
  return JSON.parse(stdout) as Probed;
}

export async function audioChannels(location: string) {
  const { streams } = await ffprobe(['-select_streams', 'a:0', '-show_entries', 'stream=channels', location]);
  return streams[0]?.channels ?? null;
}

function micros(text: string | undefined): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text ?? '');
  if (!match) throw new Error(`unreadable time ${text}`);
  const value = BigInt(match[2]) * 1_000_000n + BigInt((match[3] ?? '').padEnd(6, '0').slice(0, 6));
  return match[1] ? -value : value;
}
const baseOf = (stream: Stream) => { const [num, den] = stream.time_base.split('/').map(Number); return { num, den }; };
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

type Info = { startUs: bigint; video: Stream; audio: Stream | undefined; base: { num: number; den: number }; first: bigint };

async function inspect(location: string): Promise<Info> {
  const meta = await ffprobe(['-show_entries', STREAM_FIELDS, location]);
  const video = meta.streams.find((stream) => stream.codec_type === 'video');
  if (!video) throw new Error('no video stream');
  const head = await ffprobe(['-select_streams', 'v:0', '-show_entries', 'packet=pts,flags', '-read_intervals', `%+#${HEAD_PACKETS}`, location]);
  const first = (head.packets ?? []).flatMap((packet) => (packet.pts === undefined ? [] : [BigInt(packet.pts)])).reduce((a, b) => (b < a ? b : a));
  return { startUs: micros(meta.format.start_time), video, audio: meta.streams.find((stream) => stream.codec_type === 'audio'), base: baseOf(video), first };
}

const atOrBefore = (info: Info, pts: bigint, limit: Rational) => (pts - info.first) * BigInt(info.base.num) * BigInt(limit.den) <= BigInt(limit.num) * BigInt(info.base.den);

async function keyframeAtOrBefore(location: string, info: Info, start: Rational) {
  const origin = (Number(info.first) * info.base.num) / info.base.den + seconds(start);
  for (const reach of [20, 200, null]) {
    const from = reach === null ? '' : Math.max(0, origin - reach).toFixed(3);
    const found = await ffprobe(['-select_streams', 'v:0', '-show_entries', 'packet=pts,flags', '-read_intervals', `${from}%${(origin + 1).toFixed(3)}`, location]);
    const keys = (found.packets ?? []).filter((packet) => packet.flags.startsWith('K') && !packet.flags.includes('D') && packet.pts !== undefined && atOrBefore(info, BigInt(packet.pts), start)).map((packet) => BigInt(packet.pts!));
    if (keys.length) return keys.reduce((a, b) => (b > a ? b : a));
    if (reach !== null && origin - reach <= 0) return null;
  }
  return null;
}

const cell = (table: PtsTable, index: number) => BigInt(table.pts[index]) * BigInt(table.time_base_num);
function tableIndex(table: PtsTable, info: Info, offset: bigint) {
  const target = offset * BigInt(info.base.num) * BigInt(table.time_base_den); const scale = BigInt(info.base.den);
  let low = 0; let high = table.pts.length - 1;
  while (low < high) { const mid = (low + high) >> 1; if (cell(table, mid) * scale < target) low = mid + 1; else high = mid; }
  return cell(table, low) * scale === target ? low : -1;
}

function cutFile(location: string, startUs: bigint, lengthUs: number, out: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('aborted'));
    const child = spawn('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y', '-ss', `${startUs}us`, '-i', location, '-map', '0', '-c', 'copy', '-t', `${lengthUs}us`, out], { stdio: ['ignore', 'ignore', 'pipe'] });
    let message = '';
    child.stderr.on('data', (chunk: Buffer) => { message = (message + chunk).slice(-500); });
    const stop = () => child.kill('SIGKILL');
    signal.addEventListener('abort', stop, { once: true });
    child.once('error', reject);
    child.once('close', (code) => { signal.removeEventListener('abort', stop); if (code === 0) resolve(); else reject(new Error(`ffmpeg exited ${code}: ${message}`)); });
  });
}

const sameFields = (a: Stream | undefined, b: Stream, fields: (keyof Stream)[]) => a !== undefined && fields.every((field) => a[field] === b[field]);

async function checked(file: string, info: Info, table: PtsTable, from: number, end: Rational) {
  const cut = await ffprobe(['-show_entries', `${STREAM_FIELDS}:packet=stream_index,pts,duration,size,flags`, file]);
  const video = cut.streams.find((stream) => stream.codec_type === 'video');
  if (!video || !sameFields(video, info.video, ['codec_name', 'profile', 'width', 'height', 'pix_fmt', 'r_frame_rate'])) return null;
  const audio = cut.streams.find((stream) => stream.codec_type === 'audio');
  if (info.audio && !sameFields(audio, info.audio, ['codec_name', 'sample_rate', 'channels'])) return null;
  const packets = (cut.packets ?? []).filter((packet) => packet.stream_index === video.index);
  const lead = packets[0];
  if (!lead || !lead.flags.startsWith('K') || lead.flags.includes('D') || lead.pts !== 0 || micros(video.start_time) !== 0n) return null;
  const shown = packets.map((packet) => packet.pts!).sort((a, b) => a - b);
  if (shown[0] !== 0) return null;
  let last = from; const limit = BigInt(end.num) * BigInt(table.time_base_den);
  while (last + 1 < table.pts.length && cell(table, last + 1) * BigInt(end.den) <= limit) last += 1;
  if (shown.length < last - from + 1) return null;
  const base = baseOf(video);
  for (let index = 0; index <= last - from; index++) {
    if (BigInt(shown[index]) * BigInt(base.num) * BigInt(table.time_base_den) !== (cell(table, from + index) - cell(table, from)) * BigInt(base.den)) return null;
  }
  if (audio) {
    const sound = (cut.packets ?? []).find((packet) => packet.stream_index === audio.index);
    const unit = baseOf(audio); const length = sound?.duration !== undefined ? BigInt(Math.ceil((sound.duration * unit.num * 1_000_000) / unit.den)) : 1024n * 1_000_000n / BigInt(audio.sample_rate ?? 48000);
    const lag = micros(audio.start_time); if ((lag < 0n ? -lag : lag) > length) return null;
  }
  return packets.length;
}

export async function cutSource(location: string, table: PtsTable, spans: Span[], target: { dir: string; stem: string; ext: string }, signal: AbortSignal): Promise<CutPiece[] | null> {
  try {
    const info = await inspect(location); const pieces: CutPiece[] = [];
    for (const [index, span] of spans.entries()) {
      const key = await keyframeAtOrBefore(location, info, span.start);
      if (key === null) return null;
      const from = tableIndex(table, info, key - info.first);
      if (from < 0) return null;
      const start = rat(table.pts[from] * table.time_base_num, table.time_base_den);
      const startUs = ceilDiv(key * 1_000_000n * BigInt(info.base.num), BigInt(info.base.den)) - info.startUs;
      const file = `${target.stem}_part${index + 1}${target.ext}`; const path = join(target.dir, file);
      await cutFile(location, startUs, Math.ceil((seconds(sub(span.end, start)) + TAIL_SECONDS) * 1_000_000), path, signal);
      const frames = await checked(path, info, table, from, span.end);
      if (frames === null) return null;
      pieces.push({ path, file, start, end: span.end, frames });
    }
    return pieces;
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  }
}
