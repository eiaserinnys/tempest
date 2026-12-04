import { readFileSync } from 'node:fs';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { registerAuth } from './auth.js';
import { readConfig } from './config.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

export function buildApp(env: NodeJS.ProcessEnv = process.env) {
  const config = readConfig(env);
  const app = Fastify();
  app.register(cookie);
  registerAuth(app, config);
  app.get('/health', async () => ({ ok: true, version }));
  return app;
}
