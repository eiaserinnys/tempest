import type { EditDoc } from '@tempest/contracts';

type Entity = Record<string, unknown> & { rev?: number };
type CollPatch = { kind: 'coll'; path: string; key: 'id' | 'name'; existed: boolean; order: string[] | null; items: Record<string, Entity | null> };
type ScalarPatch = { kind: 'scalar'; path: string; before: unknown };
export type Inverse = (CollPatch | ScalarPatch)[];

const scalars = ['sequence', 'markers.beat_grid', 'text_slots', 'wrap_style', 'kerning', 'grain', 'rgb_matrix', 'audio.tracks', 'audio.mutes', 'audio.target', 'video_tracks', 'audio.order'];
function collections(a: EditDoc, b: EditDoc) {
  const langs = [...new Set([...Object.keys(a.texts), ...Object.keys(b.texts)])];
  return [
    ...(['cuts', 'cells', 'slates', 'markers.list', 'audio.clips'] as const).map((path) => ({ path, key: 'id' as const })),
    { path: 'outputs', key: 'name' as const },
    ...langs.map((lang) => ({ path: `texts.${lang}`, key: 'id' as const })),
  ];
}

function read(doc: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], doc);
}
function write(doc: unknown, path: string, value: unknown) {
  const parts = path.split('.'); const last = parts.pop()!;
  const parent = parts.reduce<Record<string, unknown>>((node, part) => node[part] as Record<string, unknown>, doc as Record<string, unknown>);
  if (value === undefined) delete parent[last]; else parent[last] = value;
}

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a); const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((key) => same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

export function commit(before: EditDoc, after: EditDoc) {
  const inverse: Inverse = []; const touched: string[] = [];
  for (const path of scalars) {
    if (!same(read(before, path), read(after, path))) { inverse.push({ kind: 'scalar', path, before: structuredClone(read(before, path)) }); touched.push(path); }
  }
  for (const { path, key } of collections(before, after)) {
    const a = (read(before, path) as Entity[] | undefined) ?? []; const b = (read(after, path) as Entity[] | undefined) ?? [];
    const aMap = new Map(a.map((item) => [item[key] as string, item])); const bMap = new Map(b.map((item) => [item[key] as string, item]));
    const items: Record<string, Entity | null> = {};
    for (const [id, item] of aMap) if (!same(item, bMap.get(id))) items[id] = structuredClone(item);
    for (const id of bMap.keys()) if (!aMap.has(id)) items[id] = null;
    const order = a.map((item) => item[key] as string); const sameOrder = same(order, b.map((item) => item[key] as string));
    if (Object.keys(items).length === 0 && sameOrder) continue;
    inverse.push({ kind: 'coll', path, key, existed: read(before, path) !== undefined, order: sameOrder ? null : order, items });
    for (const id of Object.keys(items)) {
      touched.push(`${path}:${id}`);
      const next = bMap.get(id);
      if (next && 'rev' in next) next.rev = Math.max(aMap.get(id)?.rev ?? 0, next.rev ?? 0) + 1;
    }
  }
  return { doc: after, inverse, touched };
}

export function applyInverse(doc: EditDoc, inverse: Inverse): EditDoc {
  const next = structuredClone(doc);
  for (const patch of inverse) {
    if (patch.kind === 'scalar') { write(next, patch.path, structuredClone(patch.before)); continue; }
    const current = (read(next, patch.path) as Entity[] | undefined) ?? [];
    const byId = new Map(current.map((item) => [item[patch.key] as string, item]));
    for (const [id, value] of Object.entries(patch.items)) { if (value === null) byId.delete(id); else byId.set(id, structuredClone(value)); }
    const ordered = patch.order ?? current.map((item) => item[patch.key] as string);
    const result = ordered.filter((id) => byId.has(id)).map((id) => byId.get(id)!);
    for (const [id, item] of byId) if (!ordered.includes(id)) result.push(item);
    write(next, patch.path, !patch.existed && result.length === 0 ? undefined : result);
  }
  return next;
}
