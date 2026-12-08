import { afterEach, expect, it } from 'vitest';
import { agent, batch, call, claim, finish, probeResult, proxyResult, setup, shorts50Project, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });

async function tool(app: App, name: string, args: object) {
  const response = await app.inject({
    method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    headers: { ...agent, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  });
  expect(response.statusCode).toBe(200);
  const result = response.json().result as { isError?: boolean; content: { text: string }[] };
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

it('doc_check가 검은 구간과 읽기 힘든 자막을 짚고 render_start는 같은 경고를 싣고 렌더를 만든다', async () => {
  const app = setup(); const p = await shorts50Project(app, '점검');
  const video = await upload(app, p.id, 'voice.mp4', Buffer.from('video'));
  await finish(app, video.id, 'probe', probeResult(video.id, 10));
  await finish(app, video.id, 'proxy', proxyResult(video.id));
  const edit = await batch(app, p.id, [
    { op: 'cut.add', args: { id: 'c1', media: video.id, src_in_t: t(0), src_out_t: t(2), seq_in: 0 } },
    { op: 'cut.add', args: { id: 'c2', media: video.id, src_in_t: t(2), src_out_t: t(6), seq_in: 150 } },
    { op: 'text.add', args: { id: 'quick', lang: 'KO', seq_in: 0, seq_out: 20, text: '이건 네 어절 자막' } },
    { op: 'text.add', args: { id: 'last', lang: 'KO', seq_in: 200, seq_out: 340, text: '끝' } },
    { op: 'output.upsert', args: { name: 'main', lang: 'KO' } },
  ]);
  expect(edit.statusCode).toBe(200);

  const checked = await tool(app, 'doc_check', { project_id: p.id });
  expect(checked).toEqual({
    version: edit.json().version,
    warnings: [
      { code: 'line_unread', severity: 'warning', time: 0, frame: 0, end_time: 0.4, end_frame: 20, target: { kind: 'text', id: 'quick', lang: 'KO' }, message: expect.any(String) },
      { code: 'blank_span', severity: 'warning', time: 2, frame: 100, end_time: 3, end_frame: 150, target: { kind: 'sequence' }, message: expect.any(String) },
    ],
  });

  const started = await call(app, 'POST', `/api/projects/${p.id}/render`, { outputs: ['main'] });
  expect(started.statusCode).toBe(200);
  expect(started.json().warnings).toEqual(checked.warnings);
  const job = await claim(app, ['render']);
  expect(job.id).toBe(started.json().jobs[0].id);
});
