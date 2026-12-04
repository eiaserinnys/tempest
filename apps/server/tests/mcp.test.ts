import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, claim, complete, director, finish, probeResult, project, proxyResult, runner, setup, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
const inventoryFile = fileURLToPath(new URL('./fixtures/tool_inventory.json', import.meta.url));
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

type ToolResult = { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[] };
function rpc(app: App, method: string, params: object, headers: Record<string, string> = agent) {
  return app.inject({
    method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method, params },
    headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  });
}
async function tool(app: App, name: string, args: object): Promise<ToolResult> {
  const response = await rpc(app, 'tools/call', { name, arguments: args });
  expect(response.statusCode).toBe(200);
  return response.json().result;
}
const textOf = (result: ToolResult) => JSON.parse(result.content[0].text!);

describe('MCP endpoint', () => {
  it('rejects requests without a valid bearer token', async () => {
    const app = setup();
    expect((await rpc(app, 'tools/list', {}, {})).statusCode).toBe(401);
    expect((await rpc(app, 'tools/list', {}, { authorization: 'Bearer wrong-token' })).statusCode).toBe(401);
  });

  it('lists the tools recorded in the inventory', async () => {
    const app = setup(); const response = await rpc(app, 'tools/list', {});
    expect(response.statusCode).toBe(200);
    const tools = (response.json().result.tools as { name: string; inputSchema: { properties?: object } }[])
      .map((item) => ({ name: item.name, inputs: Object.keys(item.inputSchema.properties ?? {}).sort() }))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (process.env.TEMPEST_UPDATE_TOOL_INVENTORY) writeFileSync(inventoryFile, `${JSON.stringify(tools, null, 2)}\n`);
    expect(tools).toEqual(JSON.parse(readFileSync(inventoryFile, 'utf8')));
  });

  it('returns the same conflict and held bodies as the REST batch route', async () => {
    const app = setup(); const p = await project(app, 'A'); const m = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    expect((await batch(app, p.id, [{ op: 'cut.add', args: { id: 'c1', media: m.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } }], agent, 'A')).statusCode).toBe(200);
    expect((await batch(app, p.id, [{ op: 'cut.set_opacity', target_id: 'c1', expected_rev: 1, args: { opacity: 0.5 } }], director, 'B')).statusCode).toBe(200);
    const stale = [{ op: 'cut.set_speed', target_id: 'c1', expected_rev: 1, args: { speed: 2 } }];
    const rest = await batch(app, p.id, stale, agent, 'C');
    expect(rest.statusCode).toBe(409);
    const conflict = await tool(app, 'batch_apply', { project_id: p.id, base_version: 1, batch_id: 'D', ops: stale });
    expect(conflict.isError).toBe(true); expect(textOf(conflict)).toEqual(rest.json());

    expect((await call(app, 'POST', `/api/projects/${p.id}/hold`, { hold: true }, director)).statusCode).toBe(200);
    const marker = [{ op: 'marker.add', args: { id: 'm1', frame: 1 } }];
    const heldRest = await batch(app, p.id, marker, agent, 'E');
    expect(heldRest.statusCode).toBe(409);
    const held = await tool(app, 'batch_apply', { project_id: p.id, base_version: 2, batch_id: 'F', ops: marker });
    expect(held.isError).toBe(true); expect(textOf(held)).toEqual(heldRest.json());
  });

  it.skipIf(!hasFfmpeg)('draws a PNG contact sheet from the proxy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tempest-proxy-')); const file = join(dir, 'proxy.mp4');
    try {
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-t', '2', '-pix_fmt', 'yuv420p', '-y', file]);
      const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.from('v'));
      await finish(app, video.id, 'probe', probeResult(video.id));
      const job = await claim(app, ['proxy']);
      const put = await call(app, 'POST', `/api/jobs/${job.id}/put-url`, { worker_id: 'w1', key: `proxy/${video.id}.mp4` }, runner);
      const url = new URL(put.json().url);
      expect((await call(app, 'PUT', url.pathname + url.search, readFileSync(file), { 'content-type': 'application/octet-stream' })).statusCode).toBeLessThan(300);
      expect((await complete(app, job, { ...proxyResult(video.id, 50), width: 320, height: 180, fps_num: 25 })).statusCode).toBe(200);
      const sheet = await tool(app, 'media_sheet', { media_id: video.id, from_frame: 0, to_frame: 49 });
      expect(sheet.isError).toBeFalsy();
      expect(sheet.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
      expect([...Buffer.from(sheet.content[0].data!, 'base64').subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('lists projects the same way as GET /api/projects', async () => {
    const app = setup(); await project(app, 'A'); await project(app, 'B');
    const listed = await tool(app, 'project_list', {});
    expect(listed.isError).toBeFalsy();
    expect(textOf(listed)).toEqual((await call(app, 'GET', '/api/projects')).json());
  });
});
