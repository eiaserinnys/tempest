import type { ProjectKind } from '@tempest/contracts';
import type { Database } from '../db.js';

type KindRow = { id: string; name: string; w: number; h: number; fps: string; out_fps: string; projects: number };

export function listKinds(db: Database) {
  const rows = db.prepare(`SELECT id, name, w, h, fps, out_fps, (SELECT count(*) FROM projects WHERE projects.kind = project_kinds.id) AS projects
    FROM project_kinds ORDER BY position`).all() as KindRow[];
  return rows.map(({ id, name, w, h, fps, out_fps, projects }) => ({
    id, name, sequence: { w, h, fps: JSON.parse(fps), out_fps: JSON.parse(out_fps) } as ProjectKind['sequence'], projects,
  }));
}
