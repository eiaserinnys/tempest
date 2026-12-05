import type { EditDoc } from '@tempest/contracts';
import { z } from 'zod';
import type { Database } from '../db.js';
import type { ObjectStore } from '../store/types.js';
import { HttpError, readers } from './context.js';
import { findProject, loadDoc } from './doc-store.js';
import { thumbKey } from './media-view.js';
import { ok, operation } from './operation.js';
import { canSeeMedia, canSeeProject } from './visibility.js';

const DOWNLOAD_TTL_SEC = 12 * 60 * 60;
type UsedRow = { id: string; project_id: string; uploaded_by: string; name: string; size: number; kind: string; status: string; storage_key: string };

export async function posterUrl(db: Database, store: ObjectStore, projectId: string) {
  const opening = db.prepare(`SELECT m.thumbs FROM edit_docs d, json_each(d.json, '$.cuts') c LEFT JOIN media m ON m.id = json_extract(c.value, '$.media')
    WHERE d.project_id = ? ORDER BY json_extract(c.value, '$.seq_in'), json_extract(c.value, '$.track') LIMIT 1`).get(projectId) as { thumbs: string | null } | undefined;
  const thumbs = opening?.thumbs ?? (db.prepare("SELECT thumbs FROM media WHERE project_id = ? AND kind = 'video' AND status = 'ready' AND thumbs IS NOT NULL ORDER BY rowid LIMIT 1")
    .get(projectId) as { thumbs: string } | undefined)?.thumbs;
  return thumbs ? store.getUrl(thumbKey((JSON.parse(thumbs) as { prefix: string }).prefix, 0)) : null;
}

function usedMediaIds(doc: EditDoc) {
  const cuts = doc.cuts.flatMap((cut) => [cut.media, ...(cut.layout?.panels.map((panel) => panel.media) ?? []), cut.layout?.bg.kind === 'media' ? cut.layout.bg.media : null]);
  return [...new Set([...cuts, ...doc.audio.clips.map((clip) => clip.media)].filter((id) => typeof id === 'string'))];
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
      const project = findProject(db, input.project_id);
      if (!project) throw new HttpError(404, { error: 'Not found' });
      if (!canSeeProject(db, principal, project.id)) throw new HttpError(403, { error: 'Forbidden' });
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
];
