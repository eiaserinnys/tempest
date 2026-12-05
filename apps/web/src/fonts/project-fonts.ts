import { useEffect, useMemo, useState } from 'react';
import type { Media } from '../api';

export type FontMetrics = { units_per_em: number; win_ascent: number; win_descent: number };
type FontInfo = FontMetrics & { families: string[]; full_name: string | null; postscript_name: string | null };
export type Face = { family: string | null; metrics: FontMetrics };

const FALLBACK: Face = { family: null, metrics: { units_per_em: 2048, win_ascent: 1950, win_descent: 494 } };
const loading = new Map<string, Promise<string>>();

function findFont<T extends { info: FontInfo }>(fonts: T[], name: string) {
  const same = (value: string | null) => value?.toLowerCase() === name.toLowerCase();
  return fonts.find((font) => same(font.info.postscript_name))
    ?? fonts.find((font) => same(font.info.full_name))
    ?? fonts.find((font) => font.info.families.some(same));
}

function weightClass(data: ArrayBuffer) {
  const view = new DataView(data);
  for (let record = 12; record < 12 + view.getUint16(4) * 16; record += 16) {
    if (view.getUint32(record) === 0x4f532f32) return view.getUint16(view.getUint32(record + 8) + 4);
  }
  return 400;
}

async function fetchOk(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`font request failed: ${response.status}`);
  return response;
}

async function register(id: string, metrics: FontMetrics) {
  const { url } = await (await fetchOk(`/api/media/${encodeURIComponent(id)}/url`, { method: 'POST', credentials: 'same-origin' })).json() as { url: string };
  const data = await (await fetchOk(url)).arrayBuffer();
  const percent = (units: number) => `${(units / metrics.units_per_em) * 100}%`;
  const family = `tempest-font-${id}`;
  const face = new FontFace(family, data, {
    weight: String(weightClass(data)), ascentOverride: percent(metrics.win_ascent), descentOverride: percent(metrics.win_descent), lineGapOverride: '0%',
  });
  document.fonts.add(await face.load());
  return family;
}

function load(id: string, metrics: FontMetrics) {
  let pending = loading.get(id);
  if (!pending) {
    pending = register(id, metrics);
    loading.set(id, pending);
    pending.catch(() => loading.delete(id));
  }
  return pending;
}

export function useProjectFonts(media: Media[], projectId: string, names: string[]) {
  const fonts = useMemo(() => media
    .filter((item) => item.project_id === projectId && item.kind === 'font' && item.status === 'ready' && item.probe)
    .map((item) => ({ id: item.id, info: JSON.parse(item.probe!) as FontInfo })), [media, projectId]);
  const [families, setFamilies] = useState<Map<string, string>>(new Map());
  const wanted = [...new Set(names.flatMap((name) => findFont(fonts, name)?.id ?? []))].join(' ');
  useEffect(() => {
    for (const font of fonts.filter((item) => wanted.split(' ').includes(item.id))) {
      load(font.id, font.info).then(
        (family) => setFamilies((old) => new Map(old).set(font.id, family)),
        (error: unknown) => console.warn(error),
      );
    }
  }, [fonts, wanted]);
  return (name: string): Face => {
    const font = findFont(fonts, name);
    const family = font && families.get(font.id);
    return font && family ? { family, metrics: font.info } : FALLBACK;
  };
}
