export type FontNames = { families: string[]; full_name: string | null; postscript_name: string | null };
export type FontSource = { origin: 'project' | 'bundled'; ref: string; stem: string; info: FontNames };

export const FALLBACK_FONT = 'Pretendard Black';

const same = (left: string | null, right: string) => left?.toLowerCase() === right.toLowerCase();

function match(sources: FontSource[], name: string) {
  return sources.find((font) => same(font.info.postscript_name, name) || same(font.info.full_name, name) || same(font.stem, name))
    ?? sources.find((font) => font.info.families.some((family) => same(family, name)));
}

export function resolveFonts(names: string[], project: FontSource[], bundled: FontSource[]) {
  const fallback = match(bundled, FALLBACK_FONT);
  const resolved = new Map<string, FontSource>();
  for (const name of names) {
    const font = match(project, name) ?? match(bundled, name) ?? fallback;
    if (font) resolved.set(name, font);
  }
  return resolved;
}

const STYLE_FONT = /^(Style:[ \t]*[^,\r\n]*,)([^,\r\n]*)(?=,)/gm;
const FONT_TAG = /\\fn([^\\}]+)/g;

export function assFontNames(ass: string) {
  const names = new Set<string>();
  for (const match of ass.matchAll(STYLE_FONT)) names.add(match[2].trim());
  for (const match of ass.matchAll(FONT_TAG)) names.add(match[1].trim());
  return [...names].filter(Boolean);
}

const nameInFile = (font: FontSource) => font.info.full_name ?? font.info.families[font.info.families.length - 1];

export function fontNameInAss(ass: string, resolved: Map<string, FontSource>) {
  const rename = (name: string) => { const font = resolved.get(name.trim()); return font ? nameInFile(font) : name; };
  return ass.replace(STYLE_FONT, (_all, head: string, name: string) => head + rename(name)).replace(FONT_TAG, (_all, name: string) => `\\fn${rename(name)}`);
}
