import { afterEach, expect, it } from 'vitest';
import { agent, call, clock, director, project, setup, teardown, type App } from './helpers.js';

afterEach(teardown);

function mcpGet(app: App, projectId: string) {
  return app.inject({
    method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'selection_get', arguments: { project_id: projectId } } },
    headers: { ...agent, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  });
}
async function selectionGet(app: App, projectId: string) {
  const result = (await mcpGet(app, projectId)).json().result as { isError?: boolean; content: { text: string }[] };
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content[0].text);
}
const put = (app: App, projectId: string, selection: unknown) => call(app, 'PUT', `/api/projects/${projectId}/selection`, { selection }, director);
const picked = { view: 'timeline', frame: 120, item: { kind: 'cut', id: 'c1' }, cue: { id: 't1', lang: 'KO' } };

it('director가 고른 컷, 프레임, 자막을 agent의 selection_get이 그대로 돌려준다', async () => {
  const app = setup(); const p = await project(app, 'A');
  expect((await put(app, p.id, picked)).statusCode).toBe(200);
  expect(await selectionGet(app, p.id)).toEqual({ selection: picked, updated_at: new Date(clock.now).toISOString() });
});

it('뒤 선택이 덮고 null이 지우며 프로젝트마다 따로 둔다', async () => {
  const app = setup(); const a = await project(app, 'A'); const b = await project(app, 'B');
  await put(app, a.id, picked);
  const next = { view: 'shorts', frame: 0, item: null, cue: null };
  await put(app, a.id, next);
  expect((await selectionGet(app, a.id)).selection).toEqual(next);
  expect(await selectionGet(app, b.id)).toEqual({ selection: null, updated_at: null });
  expect((await put(app, a.id, null)).statusCode).toBe(200);
  expect(await selectionGet(app, a.id)).toEqual({ selection: null, updated_at: null });
});

it('없는 프로젝트는 404, 모양이 틀린 선택은 400이다', async () => {
  const app = setup(); const p = await project(app, 'A');
  expect((await put(app, 'missing', picked)).statusCode).toBe(404);
  const missing = (await mcpGet(app, 'missing')).json().result as { isError?: boolean; content: { text: string }[] };
  expect(missing.isError).toBe(true);
  expect(JSON.parse(missing.content[0].text)).toEqual({ error: 'Not found' });
  expect((await put(app, p.id, { ...picked, frame: -1 })).statusCode).toBe(400);
  expect((await put(app, p.id, { ...picked, item: { kind: 'track', id: 'v1' } })).statusCode).toBe(400);
});
