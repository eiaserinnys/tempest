import type { EditDoc } from '@tempest/contracts';
import { slateSpans } from './grid.js';

export type SlateImage = { slate: string; lang: string; file: string; text: string; bg: string; start: number; end: number; primary: boolean };

export const safeLanguage = (lang: string) => lang.replace(/[^\p{L}\p{N}_-]/gu, '_');

export function activeLanguage(doc: EditDoc, languages: string[]) {
  const wanted = (doc.outputs.find((output) => output.preset === 'final') ?? doc.outputs[0])?.lang;
  return wanted !== undefined && languages.includes(wanted) ? wanted : languages[0];
}

export const activeFirst = (languages: string[], primary: string | undefined) => (primary === undefined ? [] : [primary, ...languages.filter((lang) => lang !== primary)]);

export function slateImages(doc: EditDoc): SlateImage[] {
  const spans = slateSpans(doc);
  const languages = [...new Set(spans.flatMap(({ slate }) => Object.keys(slate.text)))];
  const primary = activeLanguage(doc, languages);
  const ordered = activeFirst(languages, primary);
  const width = Math.max(2, String(spans.length).length);
  return spans.flatMap(({ slate, start, end }, index) => ordered.filter((lang) => lang in slate.text).map((lang) => ({
    slate: slate.id, lang, file: `slate-${String(index + 1).padStart(width, '0')}-${safeLanguage(lang)}.png`, text: slate.text[lang],
    bg: slate.bg === 'black' ? '#000000' : slate.bg, start, end, primary: lang === primary,
  })));
}
