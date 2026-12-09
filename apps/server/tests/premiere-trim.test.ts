import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { agent, batch, call, dbFileOf, finish, probeResult, project, setup, teardown, upload, type App } from './helpers.js';
import { readZip } from './zip.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skipFfmpeg = !hasFfmpeg && process.env.TEMPEST_REQUIRE_FFMPEG !== '1';
const TICKS = 254016000000;
const FPS = 60;
const WIDTH = 192; const HEIGHT = 108; const CELLS = 12;
const SECONDS = 30;

const ffmpeg = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 28 });
const ffprobe = (file: string, ...args: string[]) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', ...args, file], { maxBuffer: 1 << 28 }).toString());

function makeVideo(path: string, startOffset: number) {
  const digits = `if(lt(Y,24),if(mod(floor(N/pow(2,floor(X/16))),2),235,16),80)`;
  ffmpeg(['-f', 'lavfi', '-i', `color=black:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=${SECONDS},geq=lum='${digits}':cb=128:cr=128`,
    '-f', 'lavfi', '-i', `aevalsrc='if(lt(mod(t,1),0.02),sin(2*PI*1000*t)*0.8,0)':s=48000:d=${SECONDS}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30', '-bf', '2', '-crf', '18', '-c:a', 'aac', '-b:a', '96k', ...(startOffset ? ['-output_ts_offset', String(startOffset)] : []), path]);
}

type Packet = { pts: number; size: number };
const rational = (text: string) => { const [num, den] = text.split('/').map(Number); return { num, den }; };
function videoPackets(path: string): Packet[] {
  const data = ffprobe(path, '-select_streams', 'v:0', '-show_entries', 'packet=pts,size');
  return (data.packets as { pts: number; size: string }[]).map((packet) => ({ pts: packet.pts, size: Number(packet.size) })).sort((a, b) => a.pts - b.pts);
}
function ptsTable(path: string) {
  const { streams } = ffprobe(path, '-select_streams', 'v:0', '-show_entries', 'stream=time_base');
  const base = rational(streams[0].time_base); const pts = videoPackets(path).map((packet) => packet.pts);
  return { time_base_num: base.num, time_base_den: base.den, pts: pts.map((value) => value - pts[0]) };
}
function frameNumbers(path: string) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:v:0', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 29 });
  const size = WIDTH * HEIGHT; const numbers: number[] = [];
  for (let at = 0; at + size <= raw.length; at += size) {
    let value = 0;
    for (let bit = 0; bit < CELLS; bit++) if (raw[at + 8 * WIDTH + bit * 16 + 8] > 128) value |= 1 << bit;
    numbers.push(value);
  }
  return numbers;
}
type Pulse = { start: number; step: number; onsets: number[] };
function pulses(path: string): Pulse {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:a:0', '-f', 's16le', '-ac', '1', '-ar', '48000', '-'], { maxBuffer: 1 << 29 });
  const onsets: number[] = []; let last = -1e9;
  for (let at = 0; at < raw.length / 2; at++) {
    if (Math.abs(raw.readInt16LE(at * 2)) > 4000 && at - last > 24000) { onsets.push(at / 48000); last = at; }
  }
  const { streams } = ffprobe(path, '-select_streams', 'a:0', '-show_entries', 'stream=start_time');
  return { start: Number(streams[0].start_time), step: 1024 / 48000, onsets };
}
const streamsOf = (path: string) => ffprobe(path, '-show_streams', '-show_format').streams as Record<string, string>[];
const videoStart = (path: string) => Number(streamsOf(path).find((stream) => stream.codec_type === 'video')!.start_time);

type Variant = { file: string; table: ReturnType<typeof ptsTable>; numbers: number[]; pulse: Pulse; bytes: Buffer };
let dir = ''; const variants: Record<'zero' | 'late', Variant> = {} as never;
beforeAll(() => {
  if (skipFfmpeg) return;
  dir = mkdtempSync(join(tmpdir(), 'tempest-premiere-test-'));
  for (const [name, offset] of [['zero', 0], ['late', 1.5]] as const) {
    const file = join(dir, `${name}.mp4`); makeVideo(file, offset);
    variants[name] = { file, table: ptsTable(file), numbers: frameNumbers(file), pulse: pulses(file), bytes: readFileSync(file) };
  }
}, 120000);
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

async function sixtyFps(app: App, title: string) {
  const name = '숏츠 60'; const kinds = (await call(app, 'GET', '/api/project-kinds')).json() as { name: string }[];
  const added = await call(app, 'PUT', '/api/project-kinds', { kinds: [...kinds, { name, sequence: { w: 1080, h: 1920, fps: { num: 60, den: 1 }, out_fps: { num: 30, den: 1 } } }] });
  expect(added.statusCode).toBe(200);
  return project(app, title, name);
}
const real = (id: string, key: string | null) => ({ ...probeResult(id, SECONDS), width: WIDTH, height: HEIGHT, frames: SECONDS * FPS, pts_key: key });

async function seeded(app: App) {
  const p = await sixtyFps(app, '잘라 받기');
  const media: Record<string, { id: string }> = {};
  const objects = join(dirname(dbFileOf(app)), 'objects');
  for (const [name, variant, withTable] of [['zero.mp4', variants.zero, true], ['late.mp4', variants.late, true], ['plain.mp4', variants.zero, false]] as const) {
    const row = await upload(app, p.id, name, variant.bytes);
    const key = withTable ? `pts/${row.id}.json` : null;
    if (key) { mkdirSync(dirname(join(objects, key)), { recursive: true }); writeFileSync(join(objects, key), JSON.stringify(variant.table)); }
    await finish(app, row.id, 'probe', real(row.id, key)); media[name] = row;
  }
  const music = await upload(app, p.id, 'theme.wav', Buffer.from('music-wave-'.repeat(2000)));
  await finish(app, music.id, 'probe', { ...probeResult(music.id, 30), width: null, height: null, fps_num: null, fps_den: null, vfr: null, frames: null, codec: null, pts_key: null });
  expect((await batch(app, p.id, [
    { op: 'cut.add', args: { id: 'c1', media: media['zero.mp4'].id, src_in_t: t(4), src_out_t: t(5), seq_in: 0 } },
    { op: 'cut.add', args: { id: 'c2', media: media['zero.mp4'].id, src_in_t: t(22), src_out_t: t(23), seq_in: 60 } },
    { op: 'cut.add', args: { id: 'c3', media: media['late.mp4'].id, src_in_t: t(1205, 100), src_out_t: t(1305, 100), seq_in: 120 } },
    { op: 'cut.add', args: { id: 'c4', media: media['plain.mp4'].id, src_in_t: t(9), src_out_t: t(10), seq_in: 180 } },
    { op: 'audio.add_clip', args: { id: 'a1', track: 'music', media: music.id, seq_in: 0, seq_out: 120, level_db: 0 } },
  ])).statusCode).toBe(200);
  return { p, media };
}

type Item = { start: string; in: string; pproTicksIn: string; file: { pathurl: string; duration: string } };
function videoClips(xml: string): Item[] {
  const files = new Map<string, { pathurl: string; duration: string }>();
  for (const match of xml.matchAll(/<file id="(file-\d+)">([\s\S]*?)<\/file>/g)) files.set(match[1], { pathurl: /<pathurl>([^<]*)<\/pathurl>/.exec(match[2])![1], duration: /<duration>(\d+)<\/duration>/.exec(match[2])![1] });
  const field = (body: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(body)![1];
  return [...xml.matchAll(/<clipitem id="[^"]*">([\s\S]*?)<\/clipitem>/g)].map((match) => ({
    start: field(match[1], 'start'), in: field(match[1], 'in'), pproTicksIn: field(match[1], 'pproTicksIn'), file: files.get(/<file id="(file-\d+)"/.exec(match[1])![1])!,
  }));
}
const zipUrl = (id: string, mode: string) => `/api/projects/${id}/premiere_export.zip?mode=${mode}`;

describe('쓴 부분만 받기', () => {
  it.skipIf(skipFfmpeg)('잘린 파일은 원본과 같은 프레임을 같은 소리와 함께 재인코딩 없이 담는다', async () => {
    const app = setup(); const { p } = await seeded(app);
    const response = await call(app, 'GET', zipUrl(p.id, 'trimmed'));
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-length']).toBeUndefined();
    expect(decodeURIComponent(String(response.headers['content-disposition']).split("''")[1])).toBe('잘라 받기 (쓴 부분).zip');
    const entries = readZip(response.rawPayload); const names = entries.map((entry) => entry.name);
    const root = '잘라 받기';
    expect(names.at(-1)).toBe(`${root}/${root}.xml`);
    expect(names.filter((name) => name.includes('/media/')).map((name) => name.split('/media/')[1]).sort()).toEqual(
      ['late_part1.mp4', 'plain.mp4', 'theme.wav', 'zero_part1.mp4', 'zero_part2.mp4'].concat(names.filter((name) => /slate|title/.test(name)).map((name) => name.split('/media/')[1])).sort());
    const out = mkdtempSync(join(tmpdir(), 'tempest-premiere-out-'));
    try {
      const fileOf = (name: string) => { const path = join(out, name); writeFileSync(path, entries.find((entry) => entry.name === `${root}/media/${name}`)!.data); return path; };
      expect(entries.find((entry) => entry.name.endsWith('/plain.mp4'))!.data.equals(variants.zero.bytes)).toBe(true);
      expect(entries.find((entry) => entry.name.endsWith('/theme.wav'))!.data.length).toBe(11 * 2000);

      const clips = videoClips(entries.at(-1)!.data.toString('utf8')).filter((item) => /\.mp4$/.test(decodeURIComponent(item.file.pathurl)));
      expect(clips).toHaveLength(4);
      const expected: Record<string, { source: Variant; frame: number; file: string }> = {
        0: { source: variants.zero, frame: 240, file: 'zero_part1.mp4' }, 60: { source: variants.zero, frame: 1320, file: 'zero_part2.mp4' },
        120: { source: variants.late, frame: 723, file: 'late_part1.mp4' }, 180: { source: variants.zero, frame: 540, file: 'plain.mp4' },
      };
      for (const clip of clips) {
        const want = expected[clip.start]; const cut = decodeURIComponent(clip.file.pathurl.replace('media/', ''));
        expect(cut).toBe(want.file);
        const numbers = cut === 'plain.mp4' ? want.source.numbers : frameNumbers(fileOf(cut));
        expect(numbers[Number(clip.in)]).toBe(cut === 'plain.mp4' ? want.frame : want.source.numbers[want.frame]);
        expect(Number(clip.pproTicksIn) / TICKS * FPS).toBeCloseTo(Number(clip.in), 6);
        if (cut !== 'plain.mp4') expect(Number(clip.file.duration)).toBe(numbers.length);
      }

      for (const [name, source] of [['zero_part1.mp4', variants.zero], ['zero_part2.mp4', variants.zero], ['late_part1.mp4', variants.late]] as const) {
        const cut = fileOf(name);
        const was = streamsOf(source.file); const now = streamsOf(cut);
        for (const type of ['video', 'audio']) {
          const [a, b] = [was, now].map((list) => list.find((stream) => stream.codec_type === type)!);
          for (const field of ['codec_name', 'profile', 'width', 'height', 'pix_fmt', 'r_frame_rate', 'sample_rate', 'channels']) expect(b[field]).toBe(a[field]);
        }
        expect(entries.find((entry) => entry.name.endsWith(`/${name}`))!.data.length).toBeLessThan(source.bytes.length);
        const numbers = frameNumbers(cut); const first = numbers[0];
        expect(numbers.slice(0, 600)).toEqual(Array.from({ length: 600 }, (_, index) => first + index));
        const packets = videoPackets(cut); const original = videoPackets(source.file);
        const keep = packets.length - 4;
        expect(packets.slice(0, keep).map((packet) => packet.size)).toEqual(original.slice(first, first + keep).map((packet) => packet.size));

        const heard = pulses(cut); const begin = videoStart(cut); const sourceBegin = videoStart(source.file);
        const position = (found: Pulse, onset: number, numbersOf: number[], origin: number) => {
          const x = (found.start + onset - origin) * FPS; const at = Math.floor(x);
          return numbersOf[at] + (x - at);
        };
        const reference = source.pulse.onsets.map((onset) => position(source.pulse, onset, source.numbers, sourceBegin)).filter(Number.isFinite);
        const length = numbers.length / FPS;
        const inner = heard.onsets.filter((onset) => onset > 1 && onset < length - 2);
        expect(inner.length).toBeGreaterThan(3);
        for (const onset of inner) {
          const mine = position(heard, onset, numbers, begin);
          expect(Number.isFinite(mine)).toBe(true);
          expect(Math.min(...reference.map((value) => Math.abs(value - mine)))).toBeLessThanOrEqual(heard.step * FPS + 0.1);
        }
      }
    } finally { rmSync(out, { recursive: true, force: true }); }
  }, 120000);

  it.skipIf(skipFfmpeg)('받는 쪽이 끊으면 서버 임시 폴더가 지워진다', async () => {
    const app = setup(); const { p } = await seeded(app);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const leftovers = () => readdirSync(tmpdir()).filter((name) => name.startsWith('tempest-trim-'));
    const before = leftovers();
    await new Promise<void>((resolve) => {
      const request = http.get({ port, host: '127.0.0.1', path: zipUrl(p.id, 'trimmed'), headers: agent }, () => { request.destroy(); resolve(); });
      request.on('error', () => undefined);
    });
    for (let waited = 0; waited < 5000 && leftovers().length > before.length; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(leftovers()).toEqual(before);
  }, 30000);
});
