import { open, readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { HttpError, readers } from './context.js';
import { ok, operation } from './operation.js';

const directory = fileURLToPath(new URL('../../../../worker/tempest_worker/fonts/', import.meta.url));
const LEGACY_FAMILY = 1; const FULL_NAME = 4; const POSTSCRIPT_NAME = 6; const TYPOGRAPHIC_FAMILY = 16;
const MAC = 1; const WINDOWS = 3; const WINDOWS_ENGLISH = 0x409;

export type BundledFont = { file: string; families: string[]; full_name: string | null; postscript_name: string | null; size: number };

function nameTable(data: Buffer) {
  const count = data.readUInt16BE(2); const strings = data.readUInt16BE(4);
  const found = new Map<number, { rank: number; index: number; text: string }[]>();
  for (let index = 0; index < count; index++) {
    const at = 6 + 12 * index;
    const platform = data.readUInt16BE(at); const encoding = data.readUInt16BE(at + 2); const language = data.readUInt16BE(at + 4);
    const identifier = data.readUInt16BE(at + 6); const length = data.readUInt16BE(at + 8); const offset = data.readUInt16BE(at + 10);
    if (platform === MAC && encoding !== 0) continue;
    const raw = data.subarray(strings + offset, strings + offset + length);
    const text = platform === MAC ? raw.toString('latin1') : Buffer.from(raw).swap16().toString('utf16le');
    const rank = platform === WINDOWS && language === WINDOWS_ENGLISH ? 0 : platform === WINDOWS ? 1 : 2;
    found.set(identifier, [...(found.get(identifier) ?? []), { rank, index, text }]);
  }
  const names = (identifier: number) => (found.get(identifier) ?? []).sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.text);
  return names;
}

async function readFont(file: string): Promise<BundledFont> {
  const handle = await open(`${directory}${file}`, 'r');
  try {
    const header = Buffer.alloc(12); await handle.read(header, 0, 12, 0);
    const tables = Buffer.alloc(16 * header.readUInt16BE(4)); await handle.read(tables, 0, tables.length, 12);
    let table: { offset: number; length: number } | undefined;
    for (let at = 0; at < tables.length; at += 16) {
      if (tables.toString('latin1', at, at + 4) === 'name') table = { offset: tables.readUInt32BE(at + 8), length: tables.readUInt32BE(at + 12) };
    }
    if (!table) throw new Error(`${file} has no name table`);
    const data = Buffer.alloc(table.length); await handle.read(data, 0, data.length, table.offset);
    const names = nameTable(data);
    return {
      file, families: [...new Set([...names(TYPOGRAPHIC_FAMILY), ...names(LEGACY_FAMILY)])], full_name: names(FULL_NAME)[0] ?? null,
      postscript_name: names(POSTSCRIPT_NAME)[0] ?? null, size: (await handle.stat()).size,
    };
  } finally { await handle.close(); }
}

export const bundledFontDirectory = directory;
let listing: Promise<BundledFont[]> | undefined;
export function bundledFonts() {
  listing ??= readdir(directory).then((files) => Promise.all(files.filter((file) => /\.(ttf|otf)$/i.test(file)).sort().map(readFont)));
  return listing;
}

const dayCache = { 'cache-control': 'private, max-age=86400' };
export const bundledFontOperations = [
  operation({
    route: { method: 'GET', url: '/api/fonts' }, roles: readers.roles, input: z.object({}),
    run: async () => ({ ...ok(await bundledFonts()), headers: dayCache }),
  }),
  operation({
    route: { method: 'GET', url: '/api/fonts/:file' }, roles: readers.roles, input: z.object({ file: z.string().min(1) }),
    run: async (_services, _principal, input) => {
      if (!(await bundledFonts()).some((font) => font.file === input.file)) throw new HttpError(404, { error: 'Not found' });
      return { status: 200, body: await readFile(`${directory}${input.file}`), type: input.file.toLowerCase().endsWith('.otf') ? 'font/otf' : 'font/ttf', headers: dayCache };
    },
  }),
];
