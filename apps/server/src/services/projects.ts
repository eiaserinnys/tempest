import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Database } from '../db.js';
import { actorOf, invitedProjects } from './visibility.js';

const name = z.string().trim().min(1);
const kind = z.enum(['trailer', 'promo_fhd', 'eb_shorts', 'ssy_shorts']);
const writers = { roles: ['director', 'agent'] as ('director' | 'agent')[] };
const readers = { roles: ['director', 'agent', 'worker'] as ('director' | 'agent' | 'worker')[] };
export function registerProjects(app: FastifyInstance, db: Database, config: Config) {
  app.post('/api/categories', { config: writers }, async (request, reply) => {
    const body = z.object({ name }).parse(request.body); const id = randomUUID();
    db.prepare('INSERT INTO categories VALUES (?, ?, ?)').run(id, body.name, actorOf(request.principal!));
    return reply.code(201).send(db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
  });
  app.get('/api/categories', { config: readers }, async (request) => {
    if ('role' in request.principal! && request.principal.role === 'worker') {
      const ids = new Set(invitedProjects(db, request.principal));
      return db.prepare('SELECT DISTINCT categories.* FROM categories JOIN projects ON projects.category_id = categories.id').all().filter((category) =>
        (db.prepare('SELECT id FROM projects WHERE category_id = ?').all(category.id as string) as { id: string }[]).some((project) => ids.has(project.id)));
    }
    return db.prepare('SELECT * FROM categories').all();
  });
  app.patch<{ Params: { id: string } }>('/api/categories/:id', { config: writers }, async (request, reply) => {
    const body = z.object({ name }).parse(request.body);
    if (!db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(body.name, request.params.id).changes) return reply.code(404).send({ error: 'Not found' });
    return db.prepare('SELECT * FROM categories WHERE id = ?').get(request.params.id);
  });
  app.post('/api/projects', { config: writers }, async (request, reply) => {
    const body = z.object({ category_id: name, kind, title: name }).parse(request.body);
    if (!db.prepare('SELECT id FROM categories WHERE id = ?').get(body.category_id)) return reply.code(404).send({ error: 'Category not found' });
    const id = randomUUID(); db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?, ?)').run(id, body.category_id, body.kind, body.title, 'open');
    return reply.code(201).send(db.prepare('SELECT * FROM projects WHERE id = ?').get(id));
  });
  app.get<{ Querystring: { category_id?: string } }>('/api/projects', { config: readers }, async (request) => {
    const allowed = invitedProjects(db, request.principal!);
    return db.prepare('SELECT * FROM projects').all().filter((project) => (!request.query.category_id || project.category_id === request.query.category_id) && (!('role' in request.principal!) || request.principal.role !== 'worker' || allowed.includes(project.id as string)));
  });
  app.patch<{ Params: { id: string } }>('/api/projects/:id', { config: writers }, async (request, reply) => {
    const body = z.object({ title: name.optional(), status: z.enum(['open', 'closed']).optional() }).refine((v) => v.title !== undefined || v.status !== undefined).parse(request.body);
    const old = db.prepare('SELECT * FROM projects WHERE id = ?').get(request.params.id);
    if (!old) return reply.code(404).send({ error: 'Not found' });
    db.prepare('UPDATE projects SET title = ?, status = ? WHERE id = ?').run(body.title ?? old.title as string, body.status ?? old.status as string, request.params.id);
    return db.prepare('SELECT * FROM projects WHERE id = ?').get(request.params.id);
  });
  app.post('/api/invites', { config: { roles: ['director'] } }, async (request, reply) => {
    const body = z.object({ name, project_ids: z.array(name).min(1), expires_days: z.number().int().positive().default(30) }).parse(request.body);
    if (body.project_ids.some((id) => !db.prepare('SELECT id FROM projects WHERE id = ?').get(id))) return reply.code(404).send({ error: 'Project not found' });
    const id = randomUUID(); const token = randomBytes(32).toString('base64url'); const expires_at = Math.floor(Date.now() / 1000) + body.expires_days * 86400;
    db.prepare('INSERT INTO invites VALUES (?, ?, ?, ?, ?)').run(id, token, body.name, JSON.stringify(body.project_ids), expires_at);
    return reply.code(201).send({ id, name: body.name, project_ids: body.project_ids, expires_at, url: new URL(`/u/${token}`, config.BASE_URL).toString() });
  });
}
