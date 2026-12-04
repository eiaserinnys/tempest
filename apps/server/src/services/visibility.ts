import type { Principal } from '../auth.js';
import type { Database } from '../db.js';

export type MediaVisibility = { project_id: string; uploaded_by: string };
export function actorOf(principal: Principal) { return 'email' in principal ? principal.email : principal.actor; }
export function invitedProjects(db: Database, principal: Principal): string[] {
  if (!('role' in principal) || principal.role !== 'worker' || !('inviteId' in principal) || !principal.inviteId) return [];
  const invite = db.prepare('SELECT project_ids FROM invites WHERE id = ? AND expires_at > ?').get(principal.inviteId, Math.floor(Date.now() / 1000)) as { project_ids: string } | undefined;
  return invite ? JSON.parse(invite.project_ids) as string[] : [];
}
export function canSeeMedia(db: Database, principal: Principal, media: MediaVisibility) {
  return 'role' in principal && (principal.role !== 'worker' || media.uploaded_by === actorOf(principal) || invitedProjects(db, principal).includes(media.project_id));
}
export function canUpload(db: Database, principal: Principal, projectId: string) {
  return 'role' in principal && (principal.role !== 'worker' || invitedProjects(db, principal).includes(projectId));
}
