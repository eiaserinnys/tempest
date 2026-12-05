import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { projectKind } from '@tempest/contracts';
import type { Principal } from '../auth.js';
import { HttpError, writers, readers } from './context.js';
import { findProject, loadDoc } from './doc-store.js';
import { ok, operation } from './operation.js';
import { posterUrl } from './project-media.js';
import { actorOf, canSeeProject, invitedProjects } from './visibility.js';

const name = z.string().trim().min(1);
const id = z.string().min(1);
const isWorker = (principal: Principal) => 'role' in principal && principal.role === 'worker';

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
    tool: { name: 'project_create', description: '대분류 아래에 프로젝트를 만든다. kind가 시퀀스 규격을 정한다.' },
    route: { method: 'POST', url: '/api/projects' }, roles: writers.roles, input: z.object({ category_id: name, kind: projectKind, title: name }),
    run: ({ db }, _principal, input) => {
      if (!db.prepare('SELECT id FROM categories WHERE id = ?').get(input.category_id)) throw new HttpError(404, { error: 'Category not found' });
      const projectId = randomUUID();
      db.prepare('INSERT INTO projects (id, category_id, kind, title, status) VALUES (?, ?, ?, ?, ?)').run(projectId, input.category_id, input.kind, input.title, 'open');
      loadDoc(db, findProject(db, projectId)!);
      return ok(db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId), 201);
    },
  }),
  operation({
    tool: { name: 'project_list', description: '보이는 프로젝트 목록을 돌려준다. category_id로 좁힐 수 있다.' },
    route: { method: 'GET', url: '/api/projects' }, roles: readers.roles, input: z.object({ category_id: z.string().optional() }),
    run: async ({ db, store }, principal, input) => {
      const allowed = invitedProjects(db, principal);
      const visible = db.prepare('SELECT * FROM projects').all().filter((project) => (!input.category_id || project.category_id === input.category_id) && (!isWorker(principal) || allowed.includes(project.id as string)));
      return ok(await Promise.all(visible.map(async (project) => ({ ...project, poster_url: await posterUrl(db, store, project.id as string) }))));
    },
  }),
  operation({
    tool: { name: 'project_get', description: '프로젝트 하나의 정보를 돌려준다.' },
    route: { method: 'GET', url: '/api/projects/:project_id' }, roles: readers.roles, input: z.object({ project_id: id }),
    run: ({ db }, principal, input) => {
      const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(input.project_id);
      if (!project || !canSeeProject(db, principal, input.project_id)) throw new HttpError(404, { error: 'Not found' });
      return ok(project);
    },
  }),
  operation({
    route: { method: 'PATCH', url: '/api/projects/:project_id' }, roles: writers.roles,
    input: z.object({ project_id: id, title: name.optional(), status: z.enum(['open', 'closed']).optional() }).refine((v) => v.title !== undefined || v.status !== undefined),
    run: ({ db }, _principal, input) => {
      const old = db.prepare('SELECT * FROM projects WHERE id = ?').get(input.project_id);
      if (!old) throw new HttpError(404, { error: 'Not found' });
      db.prepare('UPDATE projects SET title = ?, status = ? WHERE id = ?').run(input.title ?? old.title as string, input.status ?? old.status as string, input.project_id);
      return ok(db.prepare('SELECT * FROM projects WHERE id = ?').get(input.project_id));
    },
  }),
  operation({
    tool: { name: 'invite_create', description: '작업자 초대 링크를 만든다. 디렉터만 쓸 수 있다.' },
    route: { method: 'POST', url: '/api/invites' }, roles: ['director'],
    input: z.object({ name, project_ids: z.array(name).min(1), expires_days: z.number().int().positive().default(30) }),
    run: ({ db, config }, _principal, input) => {
      if (input.project_ids.some((projectId) => !db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId))) throw new HttpError(404, { error: 'Project not found' });
      const inviteId = randomUUID(); const token = randomBytes(32).toString('base64url'); const expires_at = Math.floor(Date.now() / 1000) + input.expires_days * 86400;
      db.prepare('INSERT INTO invites VALUES (?, ?, ?, ?, ?)').run(inviteId, token, input.name, JSON.stringify(input.project_ids), expires_at);
      return ok({ id: inviteId, name: input.name, project_ids: input.project_ids, expires_at, url: new URL(`/u/${token}`, config.BASE_URL).toString() }, 201);
    },
  }),
];
