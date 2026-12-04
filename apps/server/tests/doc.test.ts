import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, director, project, setup, teardown, upload } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
const doc = async (app: ReturnType<typeof setup>, id: string) => (await call(app, 'GET', `/api/projects/${id}/doc`)).json();

describe('edit document batches and history', () => {
  it('rejects a stale batch with conflict and asks before a cross undo', async () => {
    const app = setup(); const p = await project(app, 'A'); const m = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    const a = await batch(app, p.id, [{ op: 'cut.add', args: { id: 'c1', media: m.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } }], agent, 'A');
    expect(a.statusCode).toBe(200); expect(a.json()).toMatchObject({ version: 1, batch_id: 'A' });
    expect((await batch(app, p.id, [{ op: 'cut.set_opacity', target_id: 'c1', expected_rev: 1, args: { opacity: 0.5 } }], director, 'B')).statusCode).toBe(200);
    const stale = await batch(app, p.id, [{ op: 'cut.set_speed', target_id: 'c1', expected_rev: 1, args: { speed: 2 } }], agent, 'C');
    expect(stale.statusCode).toBe(409);
    expect(stale.json().conflict).toEqual([expect.objectContaining({ op_index: 0, target_id: 'c1', expected_rev: 1, current_rev: 2 })]);
    expect((await doc(app, p.id))).toMatchObject({ version: 2, doc: { cuts: [{ id: 'c1', rev: 2, speed: 1, opacity: 0.5 }] } });
    const ask = await call(app, 'POST', `/api/projects/${p.id}/history/undo`, { batch_id: 'A' });
    expect(ask.statusCode).toBe(200); expect(ask.json()).toMatchObject({ needs_confirm: true, overwrites: [expect.objectContaining({ batch_id: 'B' })] });
    expect((await doc(app, p.id)).doc.cuts).toHaveLength(1);
    const done = await call(app, 'POST', `/api/projects/${p.id}/history/undo`, { batch_id: 'A', confirm: true });
    expect(done.statusCode).toBe(200);
    expect(await doc(app, p.id)).toMatchObject({ version: 3, doc: { cuts: [] } });
  });

  it('drops the oldest inverse beyond 200 batches', async () => {
    const app = setup(); const p = await project(app, 'A');
    for (let i = 0; i <= 200; i += 1) expect((await batch(app, p.id, [{ op: 'marker.add', args: { id: `m${i}`, frame: i } }], agent, `b${i}`)).statusCode).toBe(200);
    const history = (await call(app, 'GET', `/api/projects/${p.id}/history`)).json().batches as { batch_id: string; undoable: boolean }[];
    expect(history.find((b) => b.batch_id === 'b0')?.undoable).toBe(false);
    expect(history.find((b) => b.batch_id === 'b1')?.undoable).toBe(true);
    expect((await call(app, 'POST', `/api/projects/${p.id}/history/undo`, { batch_id: 'b0', confirm: true })).statusCode).toBe(410);
  });

  it('rejects a document over 1MB', async () => {
    const app = setup(); const p = await project(app, 'A');
    const big = await batch(app, p.id, [{ op: 'text.add', args: { id: 'x1', lang: 'KO', seq_in: 0, seq_out: 10, text: '가'.repeat(400000) } }]);
    expect(big.statusCode).toBe(413);
    expect(await doc(app, p.id)).toMatchObject({ version: 0, doc: { texts: { KO: [] } } });
  });

  it('holds agent batches while letting director batches through', async () => {
    const app = setup(); const p = await project(app, 'A');
    expect((await call(app, 'POST', `/api/projects/${p.id}/hold`, { hold: true }, director)).statusCode).toBe(200);
    const held = await batch(app, p.id, [{ op: 'marker.add', args: { id: 'm1', frame: 1 } }], agent);
    expect(held.statusCode).toBe(409); expect(held.json()).toMatchObject({ held: true });
    expect((await batch(app, p.id, [{ op: 'marker.add', args: { id: 'm2', frame: 2 } }], director)).statusCode).toBe(200);
    expect((await doc(app, p.id)).doc.markers.list.map((m: { id: string }) => m.id)).toEqual(['m2']);
  });

  it('lets an invited worker see other-project sources used by the invited timeline only', async () => {
    const app = setup(); const a = await project(app, 'A'); const b = await project(app, 'B');
    const used = await upload(app, b.id, 'used.mp4', Buffer.from('used')); const other = await upload(app, b.id, 'other.mp4', Buffer.from('other'));
    const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: [a.id] }, director)).json();
    const entered = await call(app, 'GET', new URL(invite.url).pathname, undefined, {}); const worker = { cookie: String(entered.headers['set-cookie']).split(';')[0] };
    expect((await call(app, 'GET', `/api/media/${used.id}`, undefined, worker)).statusCode).toBe(404);
    expect((await batch(app, a.id, [{ op: 'cut.add', args: { id: 'c1', media: used.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } }])).statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/media/${used.id}`, undefined, worker)).statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/media/${other.id}`, undefined, worker)).statusCode).toBe(404);
  });
});

describe('batch ops that target entities created earlier in the same batch', () => {
  it('edits an audio clip added in the same batch', async () => {
    const app = setup(); const p = await project(app, 'A'); const m = await upload(app, p.id, 'voice.wav', Buffer.alloc(10, 1));
    const res = await batch(app, p.id, [
      { op: 'audio.add_clip', args: { id: 'voice-1', track: 'vo', media: m.id, seq_in: 0, seq_out: 60 } },
      { op: 'audio.set_level', target_id: 'voice-1', args: { level_db: -6 } },
      { op: 'audio.set_fade', target_id: 'voice-1', expected_rev: 0, args: { fade_in: 5, fade_out: 10 } },
    ]);
    expect(res.statusCode).toBe(200);
    expect((await doc(app, p.id)).doc.audio.clips).toEqual([expect.objectContaining({ id: 'voice-1', level_db: -6, fade_in: 5, fade_out: 10 })]);
  });

  it('edits a cut added in the same batch', async () => {
    const app = setup(); const p = await project(app, 'A'); const m = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    const res = await batch(app, p.id, [
      { op: 'cut.add', args: { id: 'c1', media: m.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } },
      { op: 'cut.set_speed', target_id: 'c1', args: { speed: 2 } },
    ]);
    expect(res.statusCode).toBe(200);
  });

  it('still rejects a stale edit of a pre-existing entity next to a new one', async () => {
    const app = setup(); const p = await project(app, 'A'); const m = await upload(app, p.id, 'v.mp4', Buffer.alloc(10, 1));
    expect((await batch(app, p.id, [{ op: 'cut.add', args: { id: 'c1', media: m.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } }])).statusCode).toBe(200);
    const before = await doc(app, p.id);
    const res = await batch(app, p.id, [
      { op: 'cut.add', args: { id: 'c2', media: m.id, src_in_t: t(0), src_out_t: t(1), seq_in: 60 } },
      { op: 'cut.set_speed', target_id: 'c2', args: { speed: 2 } },
      { op: 'cut.set_speed', target_id: 'c1', expected_rev: 7, args: { speed: 2 } },
    ]);
    expect(res.statusCode).toBe(409);
    expect(res.json().conflict).toEqual([expect.objectContaining({ op_index: 2, target_id: 'c1', expected_rev: 7, current_rev: 1 })]);
    expect(await doc(app, p.id)).toEqual(before);
  });
});
