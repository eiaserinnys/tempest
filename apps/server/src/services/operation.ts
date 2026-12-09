import { OpError } from '@tempest/edit-doc';
import type { FastifyInstance } from 'fastify';
import { z, ZodError } from 'zod';
import { authorize, type Principal, type Role } from '../auth.js';
import { HttpError, type Services } from './context.js';

export type Outcome = { status: number; body: unknown; type?: string; headers?: Record<string, string>; images?: { data: Buffer; mimeType: string }[] };
type Input = z.ZodObject;
type Route = { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; url: string };
export type Operation<S extends Input = Input> = {
  tool?: { name: string; description: string };
  route?: Route;
  roles: readonly Role[];
  input: S;
  run: (services: Services, principal: Principal, input: z.output<S>) => Outcome | Promise<Outcome>;
};

export const operation = <S extends Input>(definition: Operation<S>) => definition as unknown as Operation;
export const ok = (body: unknown, status = 200): Outcome => ({ status, body });
export const invalidRequest = (error: ZodError) => ({ error: 'Invalid request', details: error.issues });

function failure(error: unknown): Outcome {
  if (error instanceof HttpError) return { status: error.status, body: error.body };
  if (error instanceof OpError) return { status: 400, body: { error: error.message, op_index: error.opIndex ?? null } };
  if (error instanceof ZodError) return { status: 400, body: invalidRequest(error) };
  throw error;
}

export async function perform(op: Operation, services: Services, principal: Principal | null, raw: unknown): Promise<Outcome> {
  const denied = authorize(principal, op.roles);
  if (denied) return denied;
  try { return await op.run(services, principal!, op.input.parse(raw)); } catch (error) { return failure(error); }
}

const fields = (value: unknown) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {});

export function registerOperations(app: FastifyInstance, services: Services, operations: Operation[]) {
  for (const op of operations) {
    if (!op.route) continue;
    app.route({
      method: op.route.method, url: op.route.url, config: { roles: op.roles },
      handler: async (request, reply) => {
        const outcome = await perform(op, services, request.principal, { ...fields(request.query), ...fields(request.body), ...fields(request.params) });
        if (outcome.type) reply.type(outcome.type);
        if (outcome.headers) reply.headers(outcome.headers);
        return reply.code(outcome.status).send(outcome.body);
      },
    });
  }
}
