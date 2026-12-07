import { z } from 'zod';
import type { Database } from '../db.js';
import { readers } from './context.js';
import { fallbackThumbKey, signedUrl } from './media-view.js';
import { ok, operation } from './operation.js';
import { sceneView, type SceneRow } from './scene-store.js';
import { canSeeMedia, canSeeProject, type MediaVisibility } from './visibility.js';

type Cut = { projectId: string; title: string; scene: string; from_marker: number | null; to_marker: number | null };
type ActiveJob = { media_id: string; kind: string; progress: number; status: string };

function usesOf(db: Database, projectIds: string) {
  const cuts = db.prepare(`SELECT p.id AS projectId, p.title, json_extract(c.value, '$.scene') AS scene,
      json_extract(c.value, '$.slot.from_marker') AS from_marker, json_extract(c.value, '$.slot.to_marker') AS to_marker
    FROM projects p JOIN edit_docs d ON d.project_id = p.id, json_each(d.json, '$.cuts') c
    WHERE p.id IN (SELECT value FROM json_each(?)) AND json_extract(c.value, '$.scene') IS NOT NULL ORDER BY p.rowid, c.key`).all(projectIds) as Cut[];
  const uses: Record<string, { projectId: string; title: string; from: number; to: number }[]> = {};
  for (const { scene, projectId, title, from_marker, to_marker } of cuts) (uses[scene] ??= []).push({ projectId, title, from: (from_marker ?? -1) + 1, to: (to_marker ?? -1) + 1 });
  return uses;
}

function activeJobs(db: Database, mediaIds: string) {
  const rows = db.prepare(`SELECT media_id, kind, progress, status FROM jobs
    WHERE status IN ('running', 'queued') AND media_id IN (SELECT value FROM json_each(?)) ORDER BY status = 'running' DESC, rowid`).all(mediaIds) as ActiveJob[];
  const jobs: Record<string, Omit<ActiveJob, 'media_id'>> = {};
  for (const { media_id, ...job } of rows) jobs[media_id] ??= job;
  return jobs;
}

function detectingAmong(db: Database, mediaIds: string) {
  return (db.prepare(`SELECT DISTINCT media_id FROM jobs WHERE kind = 'scene_detect' AND status IN ('running', 'queued') AND media_id IN (SELECT value FROM json_each(?))`)
    .all(mediaIds) as { media_id: string }[]).map((job) => job.media_id);
}

export const categoryLibraryOperations = [
  operation({
    route: { method: 'GET', url: '/api/categories/:category_id/library' }, roles: readers.roles, input: z.object({ category_id: z.string().min(1) }),
    run: async ({ db, store }, principal, input) => {
      const projects = (db.prepare('SELECT id FROM projects WHERE category_id = ?').all(input.category_id) as { id: string }[])
        .map((project) => project.id).filter((id) => canSeeProject(db, principal, id));
      const projectIds = JSON.stringify(projects);
      const media = (db.prepare('SELECT * FROM media WHERE trashed_at IS NULL AND project_id IN (SELECT value FROM json_each(?)) ORDER BY rowid').all(projectIds) as (MediaVisibility & { thumbs: string | null })[])
        .filter((item) => canSeeMedia(db, principal, item));
      const mediaIds = JSON.stringify(media.map((item) => item.id));
      const rows = db.prepare('SELECT * FROM scenes WHERE media_id IN (SELECT value FROM json_each(?)) ORDER BY media_id, in_sec').all(mediaIds) as SceneRow[];
      const strips = new Map(media.map((item) => [item.id, item.thumbs]));
      const scenes = await Promise.all(rows.map(async (row) => ({
        ...sceneView(row), clip_url: await signedUrl(store, row.clip_key),
        thumb_url: await signedUrl(store, row.thumb_key ?? fallbackThumbKey(strips.get(row.media_id) ?? null, row.in_sec + row.len_sec / 2)),
      })));
      return ok({ media, scenes, uses: usesOf(db, projectIds), jobs: activeJobs(db, mediaIds), detecting: detectingAmong(db, mediaIds) });
    },
  }),
];
