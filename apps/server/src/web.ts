import { createReadStream, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FastifyReply } from 'fastify';

export type SendIndex = (reply: FastifyReply, status: number) => FastifyReply;
export function webIndex(root: string): SendIndex {
  const index = resolve(root, 'index.html');
  return (reply, status) => (existsSync(index)
    ? reply.code(status).type('text/html; charset=utf-8').send(createReadStream(index))
    : reply.code(status).send({ error: 'Web application not built' }));
}
