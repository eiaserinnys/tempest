import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, parse, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { promisify } from 'node:util';
import type { EditDoc } from '@tempest/contracts';
import { writeAss, type SlateImage } from '@tempest/edit-doc';
import { openObject } from '../store/open-object.js';
import type { ObjectStore } from '../store/types.js';
import { bundledFontDirectory, bundledFonts } from './bundled-fonts.js';
import { HttpError, type Services } from './context.js';
import { projectFonts } from './fonts.js';

const execute = promisify(execFile);
const PARALLEL = 4;
const FALLBACK_FAMILY = 'Pretendard Black';
const DEFAULT_FONT = 'Pretendard-Black';
type FontNames = { stem: string; families: string[]; full: string | null; postscript: string | null };

const xml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const alias = (name: string, families: string[]) => `<alias><family>${xml(name)}</family><prefer>${families.map((family) => `<family>${xml(family)}</family>`).join('')}</prefer></alias>`;

function aliasesFor({ stem, families, full, postscript }: FontNames) {
  const last = families[families.length - 1];
  const others = [...new Set([full, postscript])].filter((name): name is string => Boolean(name) && !families.includes(name!));
  return [alias(stem, [last]), ...others.filter((name) => name !== stem).map((name) => alias(name, [...(full ? [full] : []), last]))];
}

async function copyObject(store: ObjectStore, key: string, target: string) {
  await pipeline(await openObject(store, key), createWriteStream(target));
}

export async function fontEnvironment(services: Services, projectId: string, doc: EditDoc, dir: string) {
  const own = join(dir, 'project-fonts'); await mkdir(own);
  const names: FontNames[] = [];
  for (const font of projectFonts(services.db, projectId)) {
    const row = services.db.prepare('SELECT storage_key FROM media WHERE id = ?').get(font.id) as { storage_key: string };
    const file = `${font.id}${extname(font.name)}`;
    await copyObject(services.store, row.storage_key, join(own, file));
    names.push({ stem: parse(file).name, families: font.info.families, full: font.info.full_name, postscript: font.info.postscript_name });
  }
  for (const font of await bundledFonts()) names.push({ stem: parse(font.file).name, families: font.families, full: font.full_name, postscript: font.postscript_name });
  const known = new Set(names.flatMap((font) => [font.stem, ...font.families, font.full, font.postscript].filter((name): name is string => Boolean(name))));
  const wanted = doc.text_slots.Default?.font ?? DEFAULT_FONT;
  const fallback = known.has(wanted) ? [] : [alias(wanted, [FALLBACK_FAMILY])];
  const extra = (services.config.TEMPEST_FONT_DIR ?? '').split(':').filter(Boolean);
  const folders = [own, bundledFontDirectory, ...extra].map((folder) => resolve(folder));
  const conf = join(dir, 'fonts.conf');
  await writeFile(conf, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>${folders.map((folder) => `<dir>${xml(folder)}</dir>`).join('')}<cachedir>${xml(join(dir, 'font-cache'))}</cachedir>${[...names.flatMap(aliasesFor), ...fallback].join('')}<match target="pattern"><edit name="family" mode="append"><string>Pretendard</string></edit></match></fontconfig>`);
  return { ...process.env, FONTCONFIG_FILE: conf };
}

export const withoutColorConversion = (ass: string) => ass.replace('ScriptType: v4.00+', 'ScriptType: v4.00+\nYCbCr Matrix: None');

export async function runFfmpeg(args: string[], env: NodeJS.ProcessEnv) {
  try { await execute('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args], { env }); } catch (error) {
    throw new HttpError(500, { error: 'ffmpeg failed', detail: String((error as { stderr?: string }).stderr ?? error).slice(-500) });
  }
}

const startSeconds = (frame: number, fps: { num: number; den: number }) => Math.floor((frame * fps.den * 100) / fps.num + 1e-8) / 100;

export async function bakeSlates(services: Services, projectId: string, doc: EditDoc, images: SlateImage[]) {
  const baked = new Map<string, Buffer>();
  if (images.length === 0) return baked;
  const dir = await mkdtemp(join(tmpdir(), 'tempest-slates-'));
  try {
    const env = await fontEnvironment(services, projectId, doc, dir);
    const queue = images.map((image, index) => ({ image, index }));
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { image, index } = next;
        const ass = join(dir, `slate-${index}.ass`); const png = join(dir, `slate-${index}.png`);
        const slate = doc.slates.find((item) => item.id === image.slate)!;
        await writeFile(ass, withoutColorConversion(writeAss({ ...doc, slates: [slate], texts: {} }, image.lang)));
        const at = Math.round((startSeconds(image.start, doc.sequence.fps) + 0.005) * 1000);
        await runFfmpeg(['-f', 'lavfi', '-i', `color=c=black:s=${doc.sequence.w}x${doc.sequence.h}:r=1000:d=0.01`,
          '-vf', `format=rgb24,setpts=PTS+${at},ass=filename=${ass}`, '-frames:v', '1', '-update', '1', png], env);
        baked.set(image.file, await readFile(png));
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, images.length) }, worker));
    return baked;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
