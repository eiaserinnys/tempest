import { z } from 'zod';
import type { Principal } from '../auth.js';
import { HttpError, readers, type Services } from './context.js';
import { loadDoc } from './doc-store.js';
import { ok, operation } from './operation.js';
import { usedMediaIds } from './project-media.js';
import { actorOf, visibleMedia } from './visibility.js';

const id = z.string().min(1);
type Owned = { id: string; project_id: string; uploaded_by: string };
type ProjectRow = { id: string; kind: string; title: string; [key: string]: unknown };

function ownMedia({ db }: Services, principal: Principal, mediaId: string) {
  const media = visibleMedia<Owned>(db, principal, mediaId);
  if (!media) throw new HttpError(404, { error: 'Not found' });
  if ('role' in principal && principal.role === 'worker' && media.uploaded_by !== actorOf(principal)) throw new HttpError(403, { error: 'Forbidden' });
  return media;
}

function usingProjects({ db }: Services, mediaId: string) {
  const projects = db.prepare('SELECT * FROM projects ORDER BY rowid').all() as ProjectRow[];
  return projects.filter((project) => {
    const { doc } = loadDoc(db, project as never);
    return usedMediaIds(doc).includes(mediaId) || doc.markers.beat_grid?.source === mediaId;
  }).map((project) => project.title);
}

export const mediaTrashOperations = [
  operation({
    route: { method: 'DELETE', url: '/api/media/:media_id' }, roles: readers.roles, input: z.object({ media_id: id }),
    run: (services, principal, input) => {
      const media = ownMedia(services, principal, input.media_id);
      const projects = usingProjects(services, media.id);
      if (projects.length) throw new HttpError(409, { used: true, error: 'Media is used by edit documents', projects });
      services.db.prepare('UPDATE media SET trashed_at = ? WHERE id = ? AND trashed_at IS NULL').run(new Date(services.now()).toISOString(), media.id);
      services.events.publish(media.project_id, { type: 'library' });
      return ok({ id: media.id, trashed: true });
    },
  }),
  operation({
    route: { method: 'POST', url: '/api/media/:media_id/restore' }, roles: readers.roles, input: z.object({ media_id: id }),
    run: (services, principal, input) => {
      const media = ownMedia(services, principal, input.media_id);
      services.db.prepare('UPDATE media SET trashed_at = NULL WHERE id = ?').run(media.id);
      services.events.publish(media.project_id, { type: 'library' });
      return ok({ id: media.id, trashed: false });
    },
  }),
];
