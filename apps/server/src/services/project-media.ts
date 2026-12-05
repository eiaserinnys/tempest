import type { EditDoc } from '@tempest/contracts';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import type { Database } from '../db.js';
import type { ObjectStore } from '../store/types.js';
import { HttpError, readers, transaction, writers } from './context.js';
import { findProject, loadDoc } from './doc-store.js';
import { thumbKey } from './media-view.js';
import { ok, operation } from './operation.js';
import { actorOf, canSeeMedia, canSeeProject, type MediaVisibility } from './visibility.js';

const DOWNLOAD_TTL_SEC = 12 * 60 * 60;
type UsedRow = { id: string; project_id: string; uploaded_by: string; name: string; size: number; kind: string; status: string; storage_key: string };

export async function posterUrl(db: Database, store: ObjectStore, projectId: string) {
  const opening = db.prepare(`SELECT m.thumbs FROM edit_docs d, json_each(d.json, '$.cuts') c LEFT JOIN media m ON m.id = json_extract(c.value, '$.media')
    WHERE d.project_id = ? ORDER BY json_extract(c.value, '$.seq_in'), json_extract(c.value, '$.track') LIMIT 1`).get(projectId) as { thumbs: string | null } | undefined;
  const thumbs = opening?.thumbs ?? (db.prepare("SELECT thumbs FROM media WHERE project_id = ? AND kind = 'video' AND status = 'ready' AND thumbs IS NOT NULL ORDER BY rowid LIMIT 1")
    .get(projectId) as { thumbs: string } | undefined)?.thumbs;
  return thumbs ? store.getUrl(thumbKey((JSON.parse(thumbs) as { prefix: string }).prefix, 0)) : null;
}

type Pictured = { id: string; probe: string | null; thumbs: string | null };

async function mediaPosterUrl(db: Database, store: ObjectStore, media: Pictured) {
  const duration = media.probe ? (JSON.parse(media.probe) as { duration: number | null }).duration : null;
  if (duration === null) return null;
  const middle = duration / 2;
  const scene = db.prepare('SELECT thumb_key FROM scenes WHERE media_id = ? AND thumb_key IS NOT NULL AND in_sec <= ? AND in_sec + len_sec > ? ORDER BY in_sec DESC LIMIT 1')
    .get(media.id, middle, middle) as { thumb_key: string } | undefined;
  if (scene) return store.getUrl(scene.thumb_key);
  if (!media.thumbs) return null;
  const { prefix, count, interval } = JSON.parse(media.thumbs) as { prefix: string; count: number; interval: number };
  if (count === 0) return null;
  const nearest = Math.min(Math.round(middle / interval), count - 1);
  return store.getUrl(thumbKey(prefix, Math.round(nearest * interval)));
}

export function usedMediaIds(doc: EditDoc) {
  const cuts = doc.cuts.flatMap((cut) => [cut.media, ...(cut.layout?.panels.map((panel) => panel.media) ?? []), cut.layout?.bg.kind === 'media' ? cut.layout.bg.media : null]);
  return [...new Set([...cuts, ...doc.audio.clips.map((clip) => clip.media)].filter((id) => typeof id === 'string'))];
}

export function addToLibrary(db: Database, projectId: string, mediaIds: string[], by: string, at: number) {
  const insert = db.prepare('INSERT OR IGNORE INTO project_media (project_id, media_id, added_by, added_at) SELECT ?, id, ?, ? FROM media WHERE id = ?');
  return mediaIds.reduce((added, mediaId) => added + Number(insert.run(projectId, by, at, mediaId).changes), 0);
}

function requireProject(db: Database, projectId: string) {
  const project = findProject(db, projectId);
  if (!project) throw new HttpError(404, { error: 'Not found' });
  return project;
}

function readableProject(db: Database, principal: Principal, projectId: string) {
  const project = requireProject(db, projectId);
  if (!canSeeProject(db, principal, project.id)) throw new HttpError(403, { error: 'Forbidden' });
  return project;
}

function numbered(names: string[]) {
  const taken = new Set<string>();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let next = name;
    for (let n = 2; taken.has(next.toLowerCase()); n++) next = `${stem} (${n})${ext}`;
    taken.add(next.toLowerCase());
    return next;
  });
}

export const projectMediaOperations = [
  operation({
    route: { method: 'GET', url: '/api/projects/:project_id/used_media' }, roles: readers.roles, input: z.object({ project_id: z.string().min(1) }),
    run: async ({ db, store }, principal, input) => {
      const project = readableProject(db, principal, input.project_id);
      const find = db.prepare('SELECT * FROM media WHERE id = ?');
      const used = usedMediaIds(loadDoc(db, project).doc)
        .map((id) => find.get(id) as UsedRow | undefined)
        .filter((media) => media !== undefined && media.status !== 'uploading' && canSeeMedia(db, principal, media)) as UsedRow[];
      const names = numbered(used.map((media) => media.name));
      return ok(await Promise.all(used.map(async (media, index) => ({
        id: media.id, name: media.name, download_name: names[index], size: media.size, kind: media.kind,
        url: await store.getUrl(media.storage_key, DOWNLOAD_TTL_SEC, names[index]),
      }))));
    },
  }),
  operation({
    tool: { name: 'library_list', description: '프로젝트 라이브러리에 담긴 소스를 돌려준다. used는 지금 편집 문서가 쓰는지, poster_url은 대표 그림 주소(없으면 null)다.' },
    route: { method: 'GET', url: '/api/projects/:project_id/library' }, roles: readers.roles, input: z.object({ project_id: z.string().min(1) }),
    run: async ({ db, store }, principal, input) => {
      const project = readableProject(db, principal, input.project_id);
      const used = new Set(usedMediaIds(loadDoc(db, project).doc));
      const rows = db.prepare(`SELECT m.*, pm.added_by, pm.added_at FROM project_media pm JOIN media m ON m.id = pm.media_id
        WHERE pm.project_id = ? AND m.trashed_at IS NULL ORDER BY pm.added_at, m.rowid`).all(project.id) as (MediaVisibility & Pictured)[];
      return ok(await Promise.all(rows.filter((media) => canSeeMedia(db, principal, media))
        .map(async (media) => ({ ...media, used: used.has(media.id), poster_url: await mediaPosterUrl(db, store, media) }))));
    },
  }),
  operation({
    tool: { name: 'library_add', description: '소스(미디어)를 프로젝트 라이브러리에 담고 새로 담긴 개수를 돌려준다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/library' }, roles: writers.roles,
    input: z.object({ project_id: z.string().min(1), media_ids: z.array(z.string().min(1)).min(1) }),
    run: ({ db, events, now }, principal, input) => {
      const project = requireProject(db, input.project_id);
      const added = transaction(db, () => {
        const find = db.prepare('SELECT id FROM media WHERE id = ?');
        const missing = input.media_ids.find((mediaId) => !find.get(mediaId));
        if (missing) throw new HttpError(404, { error: `Media not found: ${missing}` });
        return addToLibrary(db, project.id, input.media_ids, actorOf(principal), now());
      });
      events.publish(project.id, { type: 'library' });
      return ok({ added });
    },
  }),
  operation({
    tool: { name: 'library_remove', description: '프로젝트 라이브러리에서 소스를 뺀다. 지금 편집 문서가 쓰는 소스는 뺄 수 없다.' },
    route: { method: 'DELETE', url: '/api/projects/:project_id/library/:media_id' }, roles: writers.roles,
    input: z.object({ project_id: z.string().min(1), media_id: z.string().min(1) }),
    run: ({ db, events }, _principal, input) => {
      const project = requireProject(db, input.project_id);
      if (usedMediaIds(loadDoc(db, project).doc).includes(input.media_id)) throw new HttpError(409, { used: true, error: 'Media is used by the edit document' });
      db.prepare('DELETE FROM project_media WHERE project_id = ? AND media_id = ?').run(project.id, input.media_id);
      events.publish(project.id, { type: 'library' });
      return ok({ removed: true });
    },
  }),
];
