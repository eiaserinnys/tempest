import type { EditDoc } from '@tempest/contracts';
import { slateSpans } from './grid.js';

export type SlateImage = { slate: string; lang: string; file: string; text: string; bg: string; start: number; end: number; primary: boolean };

const safe = (lang: string) => lang.replace(/[^\p{L}\p{N}_-]/gu, '_');

export function slateImages(doc: EditDoc): SlateImage[] {
  const spans = slateSpans(doc);
  const languages = [...new Set(spans.flatMap(({ slate }) => Object.keys(slate.text)))];
  const wanted = doc.outputs[0]?.lang;
  const primary = wanted !== undefined && languages.includes(wanted) ? wanted : languages[0];
  const ordered = primary === undefined ? [] : [primary, ...languages.filter((lang) => lang !== primary)];
  const width = Math.max(2, String(spans.length).length);
  return spans.flatMap(({ slate, start, end }, index) => ordered.filter((lang) => lang in slate.text).map((lang) => ({
    slate: slate.id, lang, file: `slate-${String(index + 1).padStart(width, '0')}-${safe(lang)}.png`, text: slate.text[lang],
    bg: slate.bg === 'black' ? '#000000' : slate.bg, start, end, primary: lang === primary,
  })));
}
