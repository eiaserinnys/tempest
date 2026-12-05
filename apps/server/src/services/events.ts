import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { readers, type Services } from './context.js';
import { canSeeProject } from './visibility.js';

export type ProjectEvent = { type: 'doc'; version: number; batch_id: string; by: string } | { type: 'job'; job: unknown } | { type: 'hold'; hold: boolean } | { type: 'library' };

export class Events {
  private emitter = new EventEmitter().setMaxListeners(0);
  private streams = new Set<ServerResponse>();
  publish(projectId: string | null | undefined, event: ProjectEvent) { if (projectId) this.emitter.emit(projectId, event); }
  stream(projectId: string, response: ServerResponse) {
    const send = (event: ProjectEvent) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    const ping = setInterval(() => response.write(': ping\n\n'), 25_000);
    this.emitter.on(projectId, send); this.streams.add(response);
    response.on('close', () => { clearInterval(ping); this.emitter.off(projectId, send); this.streams.delete(response); });
  }
  closeAll() { for (const response of this.streams) response.end(); }
}

export function registerEvents(app: FastifyInstance, { db, events }: Services) {
  app.get<{ Params: { id: string } }>('/api/projects/:id/events', { config: readers }, async (request, reply) => {
    const row = db.prepare('SELECT version FROM edit_docs WHERE project_id = ?').get(request.params.id) as { version: number } | undefined;
    if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(request.params.id) || !canSeeProject(db, request.principal!, request.params.id)) return reply.code(404).send({ error: 'Not found' });
    reply.hijack();
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    reply.raw.write(`event: hello\ndata: ${JSON.stringify({ version: row?.version ?? 0 })}\n\n`);
    events.stream(request.params.id, reply.raw);
  });
}
