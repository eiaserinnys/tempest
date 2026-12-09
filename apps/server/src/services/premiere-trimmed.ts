import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { writeXmeml, type PtsTable, type XmemlPiece } from '@tempest/edit-doc';
import type { ZipFile } from 'yazl';
import { openObject } from '../store/open-object.js';
import type { Services } from './context.js';
import type { Prepared, ZipStore } from './premiere-export.js';
import { cutSource, usedSpans, worthCutting } from './premiere-trim.js';

async function readTable(services: Services, key: string): Promise<PtsTable | null> {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of await openObject(services.store, key)) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as PtsTable;
  } catch { return null; }
}

const split = (name: string) => { const dot = name.lastIndexOf('.'); return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: '' }; };

export async function streamTrimmed(services: Services, prepared: Prepared, zip: ZipFile, store: ZipStore, signal: AbortSignal) {
  const { usable, names, root, ranges } = prepared;
  const dir = await mkdtemp(join(tmpdir(), 'tempest-trim-'));
  const sent = (stream: Readable) => new Promise<void>((resolve) => {
    const stop = () => { stream.destroy(); resolve(); };
    if (signal.aborted) return stop();
    stream.once('close', resolve);
    signal.addEventListener('abort', stop, { once: true });
  });
  const push = async (stream: Readable, name: string) => { zip.addReadStream(stream, `${root}/media/${name}`, store); await sent(stream); };
  try {
    const pieces: Record<string, XmemlPiece[]> = {};
    for (const [index, row] of usable.entries()) {
      if (signal.aborted) return;
      const duration = row.probe ? (JSON.parse(row.probe) as { duration: number | null }).duration : null;
      const spans = row.kind === 'video' && row.pts_table_key && duration ? usedSpans(ranges[row.id] ?? [], duration) : [];
      const table = worthCutting(spans, duration ?? 0) ? await readTable(services, row.pts_table_key!) : null;
      const own = join(dir, String(index));
      let cut = null;
      if (table) {
        await mkdir(own);
        cut = await cutSource(await services.store.readLocation(row.storage_key), table, spans, { dir: own, ...split(names[index]) }, signal);
      }
      if (cut) {
        pieces[row.id] = cut.map((piece) => ({ file: piece.file, start: piece.start, end: piece.end, frames: piece.frames }));
        for (const piece of cut) await push(createReadStream(piece.path), piece.file);
      }
      await rm(own, { recursive: true, force: true });
      if (!cut) await push(await openObject(services.store, row.storage_key), names[index]);
    }
    if (signal.aborted) return;
    zip.addBuffer(Buffer.from(writeXmeml(prepared.doc, { name: prepared.project.title, sources: prepared.sources, fonts: prepared.fonts, pieces }), 'utf8'), `${root}/${root}.xml`, store);
    zip.end();
  } catch (error) {
    (zip.outputStream as unknown as Readable).destroy(error as Error);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
