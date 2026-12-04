import type { Principal } from '../auth.js';
import type { Database } from '../db.js';

export type MediaVisibility = { id: string; project_id: string; uploaded_by: string };
export function actorOf(principal: Principal) { return 'email' in principal ? principal.email : principal.actor; }
export function invitedProjects(db: Database, principal: Principal): string[] {
  if (!('role' in principal) || principal.role !== 'worker' || !('inviteId' in principal) || !principal.inviteId) return [];
  const invite = db.prepare('SELECT project_ids FROM invites WHERE id = ? AND expires_at > ?').get(principal.inviteId, Math.floor(Date.now() / 1000)) as { project_ids: string } | undefined;
  return invite ? JSON.parse(invite.project_ids) as string[] : [];
}
function usedByTimelines(db: Database, projectIds: string[], mediaId: string) {
  if (projectIds.length === 0) return false;
  return Boolean(db.prepare(`SELECT 1 FROM edit_docs d, json_each(d.json, '$.cuts') c WHERE d.project_id IN (SELECT value FROM json_each(?)) AND json_extract(c.value, '$.media') = ?
    UNION ALL SELECT 1 FROM edit_docs d, json_each(d.json, '$.audio.clips') c WHERE d.project_id IN (SELECT value FROM json_each(?)) AND json_extract(c.value, '$.media') = ? LIMIT 1`)
    .get(JSON.stringify(projectIds), mediaId, JSON.stringify(projectIds), mediaId));
}
export function canSeeMedia(db: Database, principal: Principal, media: MediaVisibility) {
  if (!('role' in principal)) return false;
  if (principal.role !== 'worker' || media.uploaded_by === actorOf(principal)) return true;
  const invited = invitedProjects(db, principal);
  return invited.includes(media.project_id) || usedByTimelines(db, invited, media.id);
}
export function visibleMedia<T extends MediaVisibility>(db: Database, principal: Principal, mediaId: string) {
  const media = db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as T | undefined;
  return media && canSeeMedia(db, principal, media) ? media : undefined;
}
export function canSeeProject(db: Database, principal: Principal, projectId: string) {
  return 'role' in principal && (principal.role !== 'worker' || invitedProjects(db, principal).includes(projectId));
}
export function canUpload(db: Database, principal: Principal, projectId: string) {
  return canSeeProject(db, principal, projectId);
}
