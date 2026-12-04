import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Database } from './db.js';
import type { SendIndex } from './web.js';

const roleSchema = z.enum(['director', 'agent', 'worker']);
export type Role = z.infer<typeof roleSchema>;
export type Principal = { email: string; role: Role } | { actor: string; role: Role; inviteId?: string } | { actor: 'job_runner' };

const sessionSchema = z.object({
  email: z.string().min(1).optional(),
  actor: z.string().min(1).optional(),
  inviteId: z.string().min(1).optional(),
  role: roleSchema,
  exp: z.number().int(),
}).refine((session) => Boolean(session.email || session.actor));

const sessionCookie = 'tempest_session';
const stateCookie = 'tempest_oauth_state';
const cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' as const };
const stateOptions = { ...cookieOptions, path: '/auth/google/callback' };
const sessionLifetime = 7 * 24 * 60 * 60;

function signature(value: string, secret: string) {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sessionToken(data: object, secret: string) {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${signature(payload, secret)}`;
}

function readSession(token: string | undefined, secret: string, db: Database): Principal | null {
  if (!token) return null;
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined || !equal(mac, signature(payload, secret))) return null;
  try {
    const session = sessionSchema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    if (!session.success || session.data.exp <= Math.floor(Date.now() / 1000)) return null;
    const { email, actor, role, inviteId } = session.data;
    if (role === 'worker') {
      if (!inviteId || !db.prepare('SELECT id FROM invites WHERE id = ? AND expires_at > ?').get(inviteId, Math.floor(Date.now() / 1000))) return null;
      return { actor: `invite:${inviteId}`, role, inviteId };
    }
    return email ? { email, role } : { actor: actor!, role };
  } catch {
    return null;
  }
}

function identify(request: FastifyRequest, config: Config, db: Database): Principal | null {
  if (config.TEMPEST_AUTH === 'dev') return { actor: 'dev', role: 'director' };
  const authorization = request.headers.authorization;
  if (authorization !== undefined) {
    if (!authorization.startsWith('Bearer ')) return null;
    const token = authorization.slice(7);
    if (equal(token, config.TEMPEST_BEARER_TOKEN)) {
      const actor = request.headers['x-tempest-actor'];
      return { actor: typeof actor === 'string' ? actor : 'agent', role: 'agent' };
    }
    if (equal(token, config.TEMPEST_WORKER_TOKEN) && request.url.split('?')[0].startsWith('/api/jobs/')) {
      return { actor: 'job_runner' };
    }
    return null;
  }
  return readSession(request.cookies[sessionCookie], config.SESSION_SECRET, db);
}

export function authorize(principal: Principal | null, roles: readonly Role[]) {
  if (!principal) return { status: 401, body: { error: 'Unauthorized' } };
  if ('role' in principal && !roles.includes(principal.role)) return { status: 403, body: { error: 'Forbidden' } };
  return null;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    roles?: readonly Role[];
    runner?: boolean;
  }
  interface FastifyRequest {
    principal: Principal | null;
  }
}

export function registerAuth(app: FastifyInstance, config: Config, db: Database, sendIndex: SendIndex) {
  app.decorateRequest('principal', null);
  app.addHook('preHandler', async (request, reply) => {
    request.principal = identify(request, config, db);
    if (request.routeOptions.config.runner) {
      if (!request.principal) return reply.code(401).send({ error: 'Unauthorized' });
      if ('role' in request.principal) return reply.code(403).send({ error: 'Forbidden' });
      return;
    }
    const roles = request.routeOptions.config.roles;
    if (!roles) return;
    const denied = authorize(request.principal, roles);
    if (denied) return reply.code(denied.status).send(denied.body);
  });

  app.get('/auth/google', async (_request, reply) => {
    const state = randomBytes(32).toString('base64url');
    const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorizationUrl.search = new URLSearchParams({
      client_id: config.GOOGLE_CLIENT_ID,
      redirect_uri: new URL('/auth/google/callback', config.BASE_URL).toString(),
      response_type: 'code',
      scope: 'openid email',
      state,
    }).toString();
    return reply.setCookie(stateCookie, state, { ...stateOptions, maxAge: 600 }).redirect(authorizationUrl.toString());
  });

  app.get<{ Querystring: { code?: string; state?: string } }>('/auth/google/callback', async (request, reply) => {
    const { code, state } = request.query;
    const expectedState = request.cookies[stateCookie];
    reply.clearCookie(stateCookie, stateOptions);
    if (typeof state !== 'string' || !expectedState || !equal(state, expectedState) || typeof code !== 'string' || !code) {
      return reply.code(400).send({ error: 'Invalid OAuth callback' });
    }
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.GOOGLE_CLIENT_ID,
        client_secret: config.GOOGLE_CLIENT_SECRET,
        redirect_uri: new URL('/auth/google/callback', config.BASE_URL).toString(),
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenResponse.ok) return reply.code(502).send({ error: 'Google token request failed' });
    const token = z.object({ access_token: z.string().min(1) }).safeParse(await tokenResponse.json());
    if (!token.success) return reply.code(502).send({ error: 'Invalid Google token response' });
    const userResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: `Bearer ${token.data.access_token}` },
    });
    if (!userResponse.ok) return reply.code(502).send({ error: 'Google user info request failed' });
    const user = z.object({ email: z.email(), email_verified: z.boolean() }).safeParse(await userResponse.json());
    if (!user.success) return reply.code(502).send({ error: 'Invalid Google user info response' });
    if (!user.data.email_verified || !config.ALLOWED_EMAILS.includes(user.data.email.toLowerCase())) return reply.redirect('/auth/denied', 303);
    return reply.setCookie(sessionCookie, sessionToken({ email: user.data.email, role: 'director', exp: Math.floor(Date.now() / 1000) + sessionLifetime }, config.SESSION_SECRET), { ...cookieOptions, maxAge: sessionLifetime }).redirect('/');
  });

  app.get<{ Params: { token: string } }>('/u/:token', async (request, reply) => {
    const invite = db.prepare('SELECT id, expires_at FROM invites WHERE token = ? AND expires_at > ?').get(request.params.token, Math.floor(Date.now() / 1000)) as { id: string; expires_at: number } | undefined;
    if (!invite) return sendIndex(reply, 410);
    const token = sessionToken({ actor: `invite:${invite.id}`, role: 'worker', inviteId: invite.id, exp: invite.expires_at }, config.SESSION_SECRET);
    return reply.setCookie(sessionCookie, token, { ...cookieOptions, expires: new Date(invite.expires_at * 1000) }).redirect('/');
  });

  app.get('/auth/denied', async (_request, reply) => sendIndex(reply, 200));

  app.post('/auth/logout', async (_request, reply) => {
    return reply.clearCookie(sessionCookie, cookieOptions).code(204).send();
  });

  app.get('/api/me', { config: { roles: ['director', 'agent', 'worker'] } }, async (request) => request.principal);
}
