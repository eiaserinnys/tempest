import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { S3Client } from '@aws-sdk/client-s3';
import type { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { registerAuth } from './auth.js';
import { readConfig } from './config.js';
import { openDatabase } from './db.js';
import { migrateEditRate } from './migrate-edit-rate.js';
import { registerMcp } from './mcp.js';
import type { Services } from './services/context.js';
import { bundledFontOperations } from './services/bundled-fonts.js';
import { categoryLibraryOperations } from './services/category-library.js';
import { docOperations } from './services/docs.js';
import { editRateOperations } from './services/edit-rate.js';
import { Events, registerEvents } from './services/events.js';
import { frameOperations } from './services/frames.js';
import { historyOperations } from './services/history.js';
import { jobOperations, registerJobs } from './services/jobs.js';
import { mediaOperations } from './services/media.js';
import { mediaTrashOperations } from './services/media-trash.js';
import { invalidRequest, registerOperations } from './services/operation.js';
import { premiereExportOperations, registerPremiereExport } from './services/premiere-export.js';
import { projectKindOperations } from './services/project-kinds.js';
import { projectMediaOperations } from './services/project-media.js';
import { prprojOperations } from './services/prproj.js';
import { projectOperations } from './services/projects.js';
import { renderSheetOperations } from './services/render-sheet.js';
import { renderOperations } from './services/renders.js';
import { sceneOperations } from './services/scenes.js';
import { selectionOperations } from './services/selection.js';
import { textOperations } from './services/texts.js';
import { FsStore } from './store/fs.js';
import { S3Store } from './store/s3.js';
import { registerStatic } from './static.js';
import { webIndex } from './web.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
type AppOptions = { webRoot?: string; s3Client?: Pick<S3Client, 'send'>; presign?: typeof getSignedUrl; now?: () => number };
export function buildApp(env: NodeJS.ProcessEnv = process.env, options: AppOptions = {}) {
  const config = readConfig(env); const app = Fastify(); const db = openDatabase(config.TEMPEST_DB_FILE); const now = options.now ?? Date.now; migrateEditRate(db, now);
  const store = config.TEMPEST_STORE === 'fs' ? new FsStore(config.TEMPEST_FS_ROOT, config.BASE_URL, config.SESSION_SECRET) : new S3Store(config, options.s3Client, options.presign);
  const root = resolve(options.webRoot ?? fileURLToPath(new URL('../../web/dist/', import.meta.url)));
  app.register(cookie);
  // @fastify/compress only covers routes added after it loads: blob routes stay above it, every other route goes in app.after.
  if (store instanceof FsStore) store.register(app);
  app.register(compress, { encodings: ['br', 'gzip'], globalDecompression: false });
  const services: Services = { db, store, config, events: new Events(), now };
  const operations = [...projectOperations, ...projectKindOperations, ...categoryLibraryOperations, ...projectMediaOperations, ...premiereExportOperations, ...mediaOperations, ...mediaTrashOperations, ...jobOperations, ...sceneOperations, ...docOperations, ...editRateOperations, ...historyOperations, ...renderOperations, ...prprojOperations, ...textOperations, ...frameOperations, ...renderSheetOperations, ...bundledFontOperations, ...selectionOperations()];
  app.after(() => {
    registerAuth(app, config, db, webIndex(root));
    registerOperations(app, services, operations); registerJobs(app, services); registerEvents(app, services); registerPremiereExport(app, services); registerMcp(app, services, operations, version);
    app.addHook('preClose', async () => { services.events.closeAll(); });
    app.addHook('onClose', async () => { db.close(); });
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof ZodError) return reply.code(400).send(invalidRequest(error));
      return reply.send(error);
    });
    app.get('/health', async () => ({ ok: true, version }));
    registerStatic(app, root, config.BASE_URL);
  });
  return app;
}
