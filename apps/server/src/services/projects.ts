import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import type { Config } from '../config.js';
import { HttpError, writers, readers } from './context.js';
import { findProject, loadDoc, projectRows } from './doc-store.js';
import { listKinds } from './kind-store.js';
import { ok, operation } from './operation.js';
import { posterUrl } from './project-media.js';
import { actorOf, canSeeProject, invitedProjects } from './visibility.js';

const name = z.string().trim().min(1);
const id = z.string().min(1);
const isWorker = (principal: Principal) => 'role' in principal && principal.role === 'worker';
type InviteRow = { id: string; token: string; name: string; project_ids: string; expires_at: number };
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inviteUrl = (config: Config, token: string) => new URL(`/u/${token}`, config.BASE_URL).toString();
const inviteView = (config: Config, row: InviteRow) => ({
  id: row.id, name: row.name, project_ids: JSON.parse(row.project_ids) as string[], expires_at: row.expires_at,
  url: inviteUrl(config, row.token), ended: row.expires_at <= nowSeconds(),
});

export const projectOperations = [
  operation({
    tool: { name: 'category_create', description: '대분류를 새로 만든다.' },
    route: { method: 'POST', url: '/api/categories' }, roles: writers.roles, input: z.object({ name }),
    run: ({ db }, principal, input) => {
      const categoryId = randomUUID();
      db.prepare('INSERT INTO categories VALUES (?, ?, ?)').run(categoryId, input.name, actorOf(principal));
      return ok(db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId), 201);
    },
  }),
  operation({
    tool: { name: 'category_list', description: '보이는 대분류 목록을 돌려준다.' },
    route: { method: 'GET', url: '/api/categories' }, roles: readers.roles, input: z.object({}),
    run: ({ db }, principal) => {
      if (!isWorker(principal)) return ok(db.prepare('SELECT * FROM categories').all());
      const ids = new Set(invitedProjects(db, principal));
      return ok(db.prepare('SELECT DISTINCT categories.* FROM categories JOIN projects ON projects.category_id = categories.id').all().filter((category) =>
        (db.prepare('SELECT id FROM projects WHERE category_id = ?').all(category.id as string) as { id: string }[]).some((project) => ids.has(project.id))));
    },
  }),
  operation({
    route: { method: 'PATCH', url: '/api/categories/:category_id' }, roles: writers.roles, input: z.object({ category_id: id, name }),
    run: ({ db }, _principal, input) => {
      if (!db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(input.name, input.category_id).changes) throw new HttpError(404, { error: 'Not found' });
      return ok(db.prepare('SELECT * FROM categories WHERE id = ?').get(input.category_id));
    },
  }),
  operation({
    tool: { name: 'project_create', description: '대분류 아래에 프로젝트를 만든다. kind는 project_kind_list에 있는 종류의 id나 이름이고, 그 종류의 규격이 첫 시퀀스가 된다.' },
    route: { method: 'POST', url: '/api/projects' }, roles: writers.roles, input: z.object({ category_id: name, kind: name, title: name }),
    run: ({ db }, _principal, input) => {
      if (!db.prepare('SELECT id FROM categories WHERE id = ?').get(input.category_id)) throw new HttpError(404, { error: 'Category not found' });
      const kinds = listKinds(db);
      const kind = kinds.find((item) => item.id === input.kind) ?? kinds.find((item) => item.name === input.kind);
      if (!kind) throw new HttpError(400, { error: `Unknown kind: ${input.kind}. Use one of: ${kinds.map((item) => `${item.id} (${item.name})`).join(', ')}` });
      const projectId = randomUUID();
      db.prepare('INSERT INTO projects (id, category_id, kind, title, status) VALUES (?, ?, ?, ?, ?)').run(projectId, input.category_id, kind.id, input.title, 'open');
      loadDoc(db, findProject(db, projectId)!);
      return ok(projectRows(db, [findProject(db, projectId)!])[0], 201);
    },
  }),
  operation({
    tool: { name: 'project_list', description: '보이는 프로젝트 목록을 돌려준다. category_id로 좁힐 수 있다.' },
    route: { method: 'GET', url: '/api/projects' }, roles: readers.roles, input: z.object({ category_id: z.string().optional() }),
    run: async ({ db, store }, principal, input) => {
      const allowed = invitedProjects(db, principal);
      const visible = db.prepare('SELECT * FROM projects').all().filter((project) => (!input.category_id || project.category_id === input.category_id) && (!isWorker(principal) || allowed.includes(project.id as string)));
      return ok(await Promise.all(projectRows(db, visible).map(async (project) => ({ ...project, poster_url: await posterUrl(db, store, project.id as string) }))));
    },
  }),
  operation({
    tool: { name: 'project_get', description: '프로젝트 하나의 정보를 돌려준다.' },
    route: { method: 'GET', url: '/api/projects/:project_id' }, roles: readers.roles, input: z.object({ project_id: id }),
    run: ({ db }, principal, input) => {
      const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(input.project_id);
      if (!project || !canSeeProject(db, principal, input.project_id)) throw new HttpError(404, { error: 'Not found' });
      return ok(projectRows(db, [project])[0]);
    },
  }),
  operation({
    route: { method: 'PATCH', url: '/api/projects/:project_id' }, roles: writers.roles,
    input: z.object({ project_id: id, title: name.optional(), status: z.enum(['open', 'closed']).optional() }).refine((v) => v.title !== undefined || v.status !== undefined),
    run: ({ db }, _principal, input) => {
      const old = db.prepare('SELECT * FROM projects WHERE id = ?').get(input.project_id);
      if (!old) throw new HttpError(404, { error: 'Not found' });
      db.prepare('UPDATE projects SET title = ?, status = ? WHERE id = ?').run(input.title ?? old.title as string, input.status ?? old.status as string, input.project_id);
      return ok(projectRows(db, [findProject(db, input.project_id)!])[0]);
    },
  }),
  operation({
    tool: { name: 'invite_create', description: '작업자 초대 링크를 만든다. 디렉터만 쓸 수 있다.' },
    route: { method: 'POST', url: '/api/invites' }, roles: ['director'],
    input: z.object({ name, project_ids: z.array(name).min(1), expires_days: z.number().int().positive().default(30) }),
    run: ({ db, config }, _principal, input) => {
      if (input.project_ids.some((projectId) => !db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId))) throw new HttpError(404, { error: 'Project not found' });
      const inviteId = randomUUID(); const token = randomBytes(32).toString('base64url'); const expires_at = nowSeconds() + input.expires_days * 86400;
      db.prepare('INSERT INTO invites VALUES (?, ?, ?, ?, ?)').run(inviteId, token, input.name, JSON.stringify(input.project_ids), expires_at);
      return ok({ id: inviteId, name: input.name, project_ids: input.project_ids, expires_at, url: inviteUrl(config, token) }, 201);
    },
  }),
  operation({
    tool: { name: 'invite_list', description: '끝난 것까지 작업자 초대를 모두 돌려준다. 디렉터만 쓸 수 있다.' },
    route: { method: 'GET', url: '/api/invites' }, roles: ['director'], input: z.object({}),
    run: ({ db, config }) => ok((db.prepare('SELECT * FROM invites ORDER BY rowid').all() as InviteRow[]).map((row) => inviteView(config, row))),
  }),
  operation({
    route: { method: 'GET', url: '/api/people' }, roles: readers.roles, input: z.object({}),
    run: ({ db }) => ok((db.prepare('SELECT id, name FROM invites ORDER BY rowid').all() as { id: string; name: string }[]).map((row) => ({ by: `invite:${row.id}`, name: row.name }))),
  }),
  operation({
    tool: { name: 'invite_revoke', description: '작업자 초대를 지금 끝낸다. 링크와 그 세션이 바로 막히고 초대 기록은 남는다. 디렉터만 쓸 수 있다.' },
    route: { method: 'DELETE', url: '/api/invites/:invite_id' }, roles: ['director'], input: z.object({ invite_id: id }),
    run: ({ db, config }, _principal, input) => {
      if (!db.prepare('UPDATE invites SET expires_at = ? WHERE id = ?').run(nowSeconds(), input.invite_id).changes) throw new HttpError(404, { error: 'Not found' });
      return ok(inviteView(config, db.prepare('SELECT * FROM invites WHERE id = ?').get(input.invite_id) as InviteRow));
    },
  }),
];
