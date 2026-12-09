import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EditDoc } from '@tempest/contracts';
import { titleSheet, type TitleImage } from '@tempest/edit-doc';
import type { Services } from './context.js';
import { fontEnvironment, runFfmpeg, withoutColorConversion } from './slate-image.js';

const alphaGraph = (ass: string) => [
  `[0]format=gbrp,ass=filename=${ass},split[onBlack][color]`, `[1]format=gbrp,ass=filename=${ass}[onWhite]`,
  `[onBlack][onWhite]blend=all_mode=difference,negate,extractplanes=g,split[alpha][mask]`, '[color][alpha]unpremultiply[straight]', '[straight][mask]alphamerge,format=rgba',
].join(';');

export async function bakeTitles(services: Services, projectId: string, doc: EditDoc, images: TitleImage[]) {
  const baked = new Map<string, Buffer>();
  if (images.length === 0) return baked;
  const dir = await mkdtemp(join(tmpdir(), 'tempest-titles-'));
  try {
    const env = await fontEnvironment(services, projectId, doc, dir);
    const languages = [...new Set(images.map((image) => image.lang))];
    await Promise.all(languages.map(async (lang, index) => {
      const own = images.filter((image) => image.lang === lang);
      const ass = join(dir, `titles-${index}.ass`);
      await writeFile(ass, withoutColorConversion(titleSheet(doc, own)));
      const backdrop = (color: string) => ['-f', 'lavfi', '-i', `color=c=${color}:s=${doc.sequence.w}x${doc.sequence.h}:r=1:d=${own.length}`];
      await runFfmpeg([...backdrop('black'), ...backdrop('white'), '-filter_complex', alphaGraph(ass), '-compression_level', '1', '-frames:v', String(own.length), join(dir, `titles-${index}-%d.png`)], env);
      for (const [n, image] of own.entries()) baked.set(image.file, await readFile(join(dir, `titles-${index}-${n + 1}.png`)));
    }));
    return baked;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
