import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { S3Client } from '@aws-sdk/client-s3';
import type { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { registerAuth } from './auth.js';
import { readConfig } from './config.js';
import { openDatabase } from './db.js';
import { registerMcp } from './mcp.js';
import type { Services } from './services/context.js';
import { docOperations } from './services/docs.js';
import { Events, registerEvents } from './services/events.js';
import { frameOperations } from './services/frames.js';
import { historyOperations } from './services/history.js';
import { jobOperations, registerJobs } from './services/jobs.js';
import { mediaOperations } from './services/media.js';
import { invalidRequest, registerOperations } from './services/operation.js';
import { prprojOperations } from './services/prproj.js';
import { projectOperations } from './services/projects.js';
import { renderOperations } from './services/renders.js';
import { sceneOperations } from './services/scenes.js';
import { textOperations } from './services/texts.js';
import { FsStore } from './store/fs.js';
import { S3Store } from './store/s3.js';
import { webIndex } from './web.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
type AppOptions = { webRoot?: string; s3Client?: Pick<S3Client, 'send'>; presign?: typeof getSignedUrl; now?: () => number };
export function buildApp(env: NodeJS.ProcessEnv = process.env, options: AppOptions = {}) {
  const config = readConfig(env); const app = Fastify(); const db = openDatabase(config.TEMPEST_DB_FILE);
  const store = config.TEMPEST_STORE === 'fs' ? new FsStore(config.TEMPEST_FS_ROOT, config.BASE_URL, config.SESSION_SECRET) : new S3Store(config, options.s3Client, options.presign);
  const root = resolve(options.webRoot ?? fileURLToPath(new URL('../../web/dist/', import.meta.url)));
  app.register(cookie);
  registerAuth(app, config, db, webIndex(root));
  if (store instanceof FsStore) store.register(app);
  const services: Services = { db, store, config, events: new Events(), now: options.now ?? Date.now };
  const operations = [...projectOperations, ...mediaOperations, ...jobOperations, ...sceneOperations, ...docOperations, ...historyOperations, ...renderOperations, ...prprojOperations, ...textOperations, ...frameOperations];
  registerOperations(app, services, operations); registerJobs(app, services); registerEvents(app, services); registerMcp(app, services, operations, version);
  app.addHook('preClose', async () => { services.events.closeAll(); });
  app.addHook('onClose', async () => { db.close(); });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) return reply.code(400).send(invalidRequest(error));
    return reply.send(error);
  });
  app.get('/health', async () => ({ ok: true, version }));
  const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
  app.setNotFoundHandler(async (request, reply) => {
    const pathname = new URL(request.url, config.BASE_URL).pathname;
    if (request.method !== 'GET' || /^\/(api|auth|blob|u|health|mcp)(\/|$)/.test(pathname)) return reply.code(404).send({ error: 'Not found' });
    const path = resolve(root, `.${decodeURIComponent(pathname)}`);
    const file = path.startsWith(root + sep) && existsSync(path) && statSync(path).isFile() ? path : resolve(root, 'index.html');
    if (!existsSync(file)) return reply.code(404).send({ error: 'Web application not built' });
    return reply.type(types[extname(file)] ?? 'application/octet-stream').send(createReadStream(file));
  });
  return app;
}
