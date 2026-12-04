import { readFileSync } from 'node:fs';
import Fastify from 'fastify';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

export function buildApp() {
  const app = Fastify();
  app.get('/health', async () => ({ ok: true, version }));
  return app;
}
