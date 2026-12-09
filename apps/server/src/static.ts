import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';

const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

export function registerStatic(app: FastifyInstance, root: string, baseUrl: string) {
  const index = resolve(root, 'index.html');
  const hashedAssets = resolve(root, 'assets') + sep;
  app.get('/*', { exposeHeadRoute: false }, async (request, reply) => {
    const pathname = new URL(request.url, baseUrl).pathname;
    if (/^\/(api|auth|blob|u|health|mcp)(\/|$)/.test(pathname)) return reply.code(404).send({ error: 'Not found' });
    const path = resolve(root, `.${decodeURIComponent(pathname)}`);
    const file = path.startsWith(root + sep) && existsSync(path) && statSync(path).isFile() ? path : index;
    if (!existsSync(file)) return reply.code(404).send({ error: 'Web application not built' });
    if (file.startsWith(hashedAssets)) reply.header('cache-control', 'public, max-age=31536000, immutable');
    else if (file === index) reply.header('cache-control', 'no-cache');
    return reply.type(types[extname(file)] ?? 'application/octet-stream').send(createReadStream(file));
  });
  app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: 'Not found' }));
}
