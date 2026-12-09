import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import type { EditDoc } from '@tempest/contracts';
import { titleSheet, type TitleImage } from '@tempest/edit-doc';
import { HttpError, type Services } from './context.js';
import { fontEnvironment, withoutColorConversion } from './slate-image.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const stackedGraph = (ass: string) => `[0]format=rgb24,ass=filename=${ass}[onBlack];[1]format=rgb24,ass=filename=${ass}[onWhite];[onBlack][onWhite]vstack`;

function pngChunk(type: string, data: Buffer) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(data, crc32(type)));
  return [head, data, crc];
}

function rgbaPng(rows: Buffer, w: number, h: number) {
  const header = Buffer.alloc(13); header.writeUInt32BE(w, 0); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([PNG_SIGNATURE, ...pngChunk('IHDR', header), ...pngChunk('IDAT', deflateSync(rows, { level: 1 })), ...pngChunk('IEND', Buffer.alloc(0))]);
}

function straightAlphaPng(stacked: Buffer, w: number, h: number) {
  const stride = w * 4 + 1; const rows = Buffer.alloc(stride * h); const clamped = new Uint8ClampedArray(rows.buffer, rows.byteOffset, rows.length);
  const onWhite = w * h * 3;
  for (let y = 0, src = 0; y < h; y++) {
    for (let x = 0, out = y * stride + 1; x < w; x++, src += 3, out += 4) {
      const alpha = 255 - (stacked[onWhite + src + 1] - stacked[src + 1]);
      if (alpha <= 0) continue;
      clamped[out] = (stacked[src] * 255) / alpha; clamped[out + 1] = (stacked[src + 1] * 255) / alpha; clamped[out + 2] = (stacked[src + 2] * 255) / alpha; clamped[out + 3] = alpha;
    }
  }
  return rgbaPng(rows, w, h);
}

async function eachStackedFrame(args: string[], env: NodeJS.ProcessEnv, frameBytes: number, count: number, take: (frame: Buffer, n: number) => void) {
  const child = spawn('ffmpeg', ['-hide_banner', '-v', 'error', ...args, '-frames:v', String(count), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let detail = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => { detail = (detail + text).slice(-500); });
  const closed = new Promise<number | null>((resolve) => { child.once('error', (error) => { detail += String(error); resolve(null); }).once('close', resolve); });
  const frame = Buffer.allocUnsafe(frameBytes); let filled = 0; let frames = 0;
  try {
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
      for (let at = 0; at < chunk.length;) {
        const size = Math.min(chunk.length - at, frameBytes - filled);
        chunk.copy(frame, filled, at, at + size); filled += size; at += size;
        if (filled === frameBytes) { take(frame, frames++); filled = 0; }
      }
    }
  } catch (error) { child.kill(); throw error; }
  if ((await closed) !== 0 || frames !== count) throw new HttpError(500, { error: 'ffmpeg failed', detail: detail || `${frames} of ${count} frames` });
}

export async function bakeTitles(services: Services, projectId: string, doc: EditDoc, images: TitleImage[]) {
  const baked = new Map<string, Buffer>();
  if (images.length === 0) return baked;
  const dir = await mkdtemp(join(tmpdir(), 'tempest-titles-'));
  try {
    const env = await fontEnvironment(services, projectId, doc, dir);
    const { w, h } = doc.sequence;
    const languages = [...new Set(images.map((image) => image.lang))];
    await Promise.all(languages.map(async (lang, index) => {
      const own = images.filter((image) => image.lang === lang);
      const ass = join(dir, `titles-${index}.ass`);
      await writeFile(ass, withoutColorConversion(titleSheet(doc, own)));
      const backdrop = (color: string) => ['-f', 'lavfi', '-i', `color=c=${color}:s=${w}x${h}:r=1:d=${own.length}`];
      await eachStackedFrame([...backdrop('black'), ...backdrop('white'), '-filter_complex', stackedGraph(ass)], env, w * h * 6, own.length,
        (frame, n) => baked.set(own[n].file, straightAlphaPng(frame, w, h)));
    }));
    return baked;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
