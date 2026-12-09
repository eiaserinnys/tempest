import { useEffect, useMemo, useState } from 'react';
import type { Media } from '../api';
import { assFontNames, FALLBACK_FONT, fontNameInAss, resolveFonts, type FontNames, type FontSource } from './ass-fonts';

export type AssWithFonts = { ass: string; fonts: { key: string; data: Uint8Array }[] };

const stemOf = (file: string) => file.replace(/\.[^.]+$/, '');
const sourceKey = (font: FontSource) => `${font.origin}:${font.ref}`;
let bundledList: Promise<FontSource[]> | undefined;
const bytes = new Map<string, Promise<Uint8Array>>();

async function fetchOk(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: 'same-origin', ...init });
  if (!response.ok) throw new Error(`font request failed: ${response.status} ${url}`);
  return response;
}

function bundledFonts() {
  bundledList ??= fetchOk('/api/fonts').then((response) => response.json() as Promise<(FontNames & { file: string })[]>)
    .then((fonts) => fonts.map((font): FontSource => ({ origin: 'bundled', ref: font.file, stem: stemOf(font.file), info: font })));
  bundledList.catch(() => { bundledList = undefined; });
  return bundledList;
}

function fontBytes(font: FontSource) {
  const key = sourceKey(font);
  let pending = bytes.get(key);
  if (!pending) {
    pending = (async () => {
      const url = font.origin === 'bundled' ? `/api/fonts/${encodeURIComponent(font.ref)}`
        : (await (await fetchOk(`/api/media/${encodeURIComponent(font.ref)}/url`, { method: 'POST' })).json() as { url: string }).url;
      return new Uint8Array(await (await fetchOk(url)).arrayBuffer());
    })();
    bytes.set(key, pending);
    pending.catch(() => bytes.delete(key));
  }
  return pending;
}

async function load(resolved: Map<string, FontSource>) {
  const used = [...new Set(resolved.values())];
  const results = await Promise.allSettled(used.map(fontBytes));
  const fonts: AssWithFonts['fonts'] = [];
  const failed = new Set<FontSource>();
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') fonts.push({ key: sourceKey(used[index]), data: result.value });
    else { console.warn(result.reason); failed.add(used[index]); }
  });
  return { fonts, failed };
}

export function useAssWithFonts(ass: string | null, media: Media[], projectId: string) {
  const project = useMemo(() => media
    .filter((item) => item.project_id === projectId && item.kind === 'font' && item.status === 'ready' && item.probe)
    .map((item): FontSource => ({ origin: 'project', ref: item.id, stem: stemOf(item.name), info: JSON.parse(item.probe!) as FontNames })), [media, projectId]);
  const [loaded, setLoaded] = useState<AssWithFonts | null>(null);
  useEffect(() => {
    if (ass === null) { setLoaded(null); return; }
    let current = true;
    (async () => {
      const names = [...assFontNames(ass), FALLBACK_FONT];
      const bundled = await bundledFonts();
      let usable = project;
      let resolved = resolveFonts(names, usable, bundled);
      let { fonts, failed } = await load(resolved);
      if (failed.size) {
        usable = usable.filter((font) => !failed.has(font));
        resolved = resolveFonts(names, usable, bundled);
        ({ fonts } = await load(resolved));
      }
      if (current) setLoaded({ ass: fontNameInAss(ass, resolved), fonts });
    })().catch((error: unknown) => { console.warn(error); if (current) setLoaded({ ass, fonts: [] }); });
    return () => { current = false; };
  }, [ass, project]);
  return loaded;
}
