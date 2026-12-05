import type { FontInfo } from '@tempest/contracts';
import type { Database } from '../db.js';

export type ProjectFont = { id: string; name: string; info: FontInfo };

export function projectFonts(db: Database, projectId: string): ProjectFont[] {
  const rows = db.prepare("SELECT id, name, probe FROM media WHERE project_id = ? AND kind = 'font' AND status = 'ready' AND trashed_at IS NULL ORDER BY rowid")
    .all(projectId) as { id: string; name: string; probe: string }[];
  return rows.map((row) => ({ id: row.id, name: row.name, info: JSON.parse(row.probe) as FontInfo }));
}

export function findFont(fonts: ProjectFont[], name: string) {
  const same = (value: string | null) => value?.toLowerCase() === name.toLowerCase();
  return fonts.find((font) => same(font.info.postscript_name))
    ?? fonts.find((font) => same(font.info.full_name))
    ?? fonts.find((font) => font.info.families.some(same));
}
