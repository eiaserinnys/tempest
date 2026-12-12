import type { FontInfo } from '@tempest/contracts';
import type { Database } from '../db.js';
import { bundledFonts, type BundledFont } from './bundled-fonts.js';

export type ProjectFont = { id: string; name: string; info: FontInfo };

export function projectFonts(db: Database, projectId: string): ProjectFont[] {
  const rows = db.prepare(`SELECT m.id, m.name, m.probe FROM media m
    WHERE m.kind = 'font' AND m.status = 'ready' AND m.trashed_at IS NULL
      AND (m.project_id = ? OR EXISTS (SELECT 1 FROM project_media pm WHERE pm.project_id = ? AND pm.media_id = m.id))
    ORDER BY m.rowid`).all(projectId, projectId) as { id: string; name: string; probe: string }[];
  return rows.map((row) => ({ id: row.id, name: row.name, info: JSON.parse(row.probe) as FontInfo }));
}

const same = (value: string | null, name: string) => value?.toLowerCase() === name.toLowerCase();
const stem = (file: string) => file.replace(/\.[^.]+$/, '');

export function findFont(fonts: ProjectFont[], name: string) {
  return fonts.find((font) => same(font.info.postscript_name, name))
    ?? fonts.find((font) => same(font.info.full_name, name))
    ?? fonts.find((font) => font.info.families.some((family) => same(family, name)));
}

const bundledHas = (bundled: BundledFont[], name: string) => bundled.some((font) =>
  same(stem(font.file), name) || font.families.some((family) => same(family, name)) || same(font.full_name, name) || same(font.postscript_name, name));

export async function projectFontChecker(db: Database, projectId: string) {
  const project = projectFonts(db, projectId);
  const bundled = await bundledFonts();
  return (name: string) => findFont(project, name) !== undefined
    || project.some((font) => same(stem(font.name), name))
    || bundledHas(bundled, name);
}
