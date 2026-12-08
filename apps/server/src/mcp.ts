import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Principal } from './auth.js';
import { readers, type Services } from './services/context.js';
import { perform, type Operation, type Outcome } from './services/operation.js';

const image = (data: Buffer, mimeType: string) => ({ type: 'image' as const, data: data.toString('base64'), mimeType });

function content(outcome: Outcome) {
  if (outcome.type === 'image/png') return [image(outcome.body as Buffer, outcome.type)];
  const text = { type: 'text' as const, text: typeof outcome.body === 'string' ? outcome.body : JSON.stringify(outcome.body) };
  return [text, ...(outcome.images ?? []).map(({ data, mimeType }) => image(data, mimeType))];
}

export function registerMcp(app: FastifyInstance, services: Services, operations: Operation[], version: string) {
  const tools = new Map(operations.flatMap((op) => (op.tool ? [[op.tool.name, op] as const] : [])));
  const listing: Tool[] = [...tools.values()].map((op) => ({
    name: op.tool!.name, description: op.tool!.description,
    inputSchema: z.toJSONSchema(op.input, { io: 'input', unrepresentable: 'any' }) as Tool['inputSchema'],
  }));

  function server(principal: Principal) {
    const mcp = new Server({ name: 'tempest', version }, { capabilities: { tools: {} } });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listing }));
    mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
      const op = tools.get(request.params.name);
      if (!op) return { isError: true, content: content({ status: 404, body: { error: `Unknown tool: ${request.params.name}` } }) };
      const outcome = await perform(op, services, principal, request.params.arguments ?? {});
      return outcome.status >= 400 ? { isError: true, content: content(outcome) } : { content: content(outcome) };
    });
    return mcp;
  }

  app.post('/mcp', { config: readers }, async (request, reply) => {
    const mcp = server(request.principal!);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on('close', () => { void transport.close(); void mcp.close(); });
    await mcp.connect(transport);
    await transport.handleRequest(request.raw, reply.raw, request.body);
  });
  app.route({ method: ['GET', 'DELETE'], url: '/mcp', config: readers, handler: async (_request, reply) => reply.code(405).send({ error: 'Method not allowed' }) });
}
