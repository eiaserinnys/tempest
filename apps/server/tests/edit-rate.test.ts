import { DatabaseSync } from 'node:sqlite';
import { writeAss } from '@tempest/edit-doc';
import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, dbFileOf, director, legacySeed, project, restart, setup, teardown, type LegacyDoc } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
const F30 = t(30000, 1001); const F60 = t(60000, 1001);

function oldCut(id: string, seqIn: number, seqOut: number, extra: object = {}) {
  return { id, rev: 1, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(10), seq_in: seqIn, seq_out: seqOut, speed: 1, track: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0, ...extra };
}
function oldDoc(fps: { num: number; den: number }, extra: object = {}) {
  return {
    schema: 'edit/3', sequence: { w: 2560, h: 1440, fps, length: 0 }, markers: { beat_grid: { bpm: 120, offset_frame: 0, bars: 4, source: null }, list: [] },
    cuts: [oldCut('front', 200, 300), oldCut('s', 300, 324, { slot: { from_marker: 20, to_marker: 24 } })], slates: [], text_slots: {},
    texts: { EN: [], KO: [{ id: 'x1', rev: 1, seq_in: 25, seq_out: 75, text: '안녕', slot: null, pos: null, size: null, color: null }] },
    audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], ...extra,
  };
}
const legacy = (project: string, fps: { num: number; den: number }, version = 7, extra: Partial<LegacyDoc> = {}): LegacyDoc => ({
  project, kind: 'trailer', version, doc: oldDoc(fps),
  batches: [{ batch_id: 'old-batch', inverse: [{ kind: 'scalar', path: 'sequence', before: { w: 2560, h: 1440, fps, length: 0 } }] }], ...extra,
});
const docOf = async (app: ReturnType<typeof setup>, id: string) => (await call(app, 'GET', `/api/projects/${id}/doc`, undefined, director)).json();
const history = async (app: ReturnType<typeof setup>, id: string) => (await call(app, 'GET', `/api/projects/${id}/history`, undefined, director)).json().batches as { kind: string; name: string | null; undoable: boolean }[];
const rows = (file: string, sql: string, ...params: string[]) => { const db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare(sql).all(...params) as Record<string, unknown>[]; } finally { db.close(); } };

describe('edit rate migration at server start', () => {
  it('migrate-29.97: converts a 29.97 document once, copies the old one and cuts the history', async () => {
    const app = setup({ seed: legacySeed([legacy('p30', F30)]) }); const file = dbFileOf(app);
    const view = await docOf(app, 'p30');
    expect(view.version).toBe(8);
    expect(view.doc.sequence).toMatchObject({ fps: F60, out_fps: F30 });
    const cuts = Object.fromEntries(view.doc.cuts.map((c: { id: string }) => [c.id, c]));
    expect(cuts.s.seq_in).toBe(599); expect(cuts.front.seq_out).toBe(599);
    const [pre] = rows(file, 'SELECT version, json FROM edit_docs_pre60 WHERE project_id = ?', 'p30');
    expect(pre.version).toBe(7); expect(JSON.parse(pre.json as string).sequence.fps).toEqual(F30);
    expect(rows(file, 'SELECT unit_version FROM edit_docs WHERE project_id = ?', 'p30')).toEqual([{ unit_version: 8 }]);
    const batches = await history(app, 'p30');
    expect(batches.filter((b) => b.undoable)).toHaveLength(0);
    expect(batches.filter((b) => b.kind === 'checkpoint')).toHaveLength(1);

    const again = await restart(app);
    expect((await docOf(again.app, 'p30')).version).toBe(8);
    expect((await docOf(again.app, 'p30')).doc.cuts.map((c: { seq_in: number }) => c.seq_in)).toEqual(view.doc.cuts.map((c: { seq_in: number }) => c.seq_in));
    expect((await history(again.app, 'p30')).filter((b) => b.kind === 'checkpoint')).toHaveLength(1);
  });

  it('migrate-59.94: keeps frames, adds out_fps, and drops the old sequence inverse', async () => {
    const app = setup({ seed: legacySeed([legacy('p60', F60)]) });
    const view = await docOf(app, 'p60');
    expect(view.version).toBe(8);
    expect(view.doc.sequence).toMatchObject({ fps: F60, out_fps: F60 });
    expect(view.doc.cuts.map((c: { id: string; seq_in: number; seq_out: number }) => [c.id, c.seq_in, c.seq_out])).toEqual([['front', 200, 300], ['s', 300, 324]]);
    const undo = await call(app, 'POST', '/api/projects/p60/history/undo', { batch_id: 'old-batch', confirm: true }, director);
    expect(undo.statusCode).toBe(410);
    expect((await docOf(app, 'p60')).version).toBe(8);
  });

  it('ass-same: ASS text of a 25 fps document is the same after it becomes 50/25', async () => {
    const old = oldDoc(t(25), { markers: { beat_grid: null, list: [] }, cuts: [] });
    const expected = writeAss(old as never, 'KO');
    const app = setup({ seed: legacySeed([{ project: 'ssy', kind: 'ssy_shorts', version: 3, doc: old }]) });
    const view = await docOf(app, 'ssy');
    expect(view.doc.sequence).toMatchObject({ fps: t(50), out_fps: t(25) });
    expect(view.doc.texts.KO[0]).toMatchObject({ seq_in: 50, seq_out: 150 });
    const ass = await call(app, 'GET', '/api/projects/ssy/texts/KO/ass', undefined, director);
    expect(ass.statusCode).toBe(200); expect(ass.body).toBe(expected);
  });
});

describe('edit rate route and the version boundary', () => {
  it('edit-rate-route: director only, three values, same value changes nothing', async () => {
    const app = setup(); const p = await project(app, 'T');
    expect((await batch(app, p.id, [{ op: 'marker.add', args: { id: 'm1', frame: 600 } }])).statusCode).toBe(200);
    const url = `/api/projects/${p.id}/edit_rate`;
    expect((await call(app, 'POST', url, { fps: 60, base_version: 1 }, agent)).statusCode).toBe(403);
    expect((await call(app, 'POST', url, { fps: 55, base_version: 1 }, director)).statusCode).toBe(400);
    const same = await call(app, 'POST', url, { fps: 59.94, base_version: 1 }, director);
    expect(same.statusCode).toBe(200); expect(same.json()).toMatchObject({ version: 1, changed: false });
    expect((await docOf(app, p.id)).version).toBe(1);

    const changed = await call(app, 'POST', url, { fps: 60, base_version: 1 }, director);
    expect(changed.statusCode).toBe(200); expect(changed.json()).toMatchObject({ version: 2, unit_version: 2, changed: true });
    const view = await docOf(app, p.id);
    expect(view.doc.sequence).toMatchObject({ fps: t(60), out_fps: F60 }); expect(view.doc.markers.list[0].frame).toBe(601);
    const batches = await history(app, p.id);
    expect(batches.filter((b) => b.undoable)).toHaveLength(0);
    expect(batches[0]).toMatchObject({ kind: 'checkpoint', name: '편집 단위 60' });
    expect((await call(app, 'POST', `/api/projects/${p.id}/history/undo`, {}, director)).statusCode).toBe(404);
    expect((await call(app, 'POST', url, { fps: 50, base_version: 1 }, director)).statusCode).toBe(409);
  });

  it('stale-base: a batch from before the boundary is refused with 409 reload, for REST and MCP, and changes nothing', async () => {
    const app = setup(); const p = await project(app, 'T');
    expect((await batch(app, p.id, [{ op: 'marker.add', args: { id: 'm1', frame: 10 } }])).statusCode).toBe(200);
    expect((await call(app, 'POST', `/api/projects/${p.id}/edit_rate`, { fps: 50, base_version: 1 }, director)).statusCode).toBe(200);
    const stale = (batch_id: string, base_version: number) => call(app, 'POST', `/api/projects/${p.id}/batch`, { base_version, batch_id, ops: [{ op: 'marker.add', args: { id: 'm2', frame: 20 } }] }, agent);

    const refused = await stale('s1', 1);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ conflict: [], reload: true, version: 2, unit_version: 2 });
    expect((await docOf(app, p.id)).doc.markers.list.map((m: { id: string }) => m.id)).toEqual(['m1']);
    expect((await docOf(app, p.id)).version).toBe(2);

    const mcp = await app.inject({
      method: 'POST', url: '/mcp', headers: { ...agent, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'batch_apply', arguments: { project_id: p.id, base_version: 1, batch_id: 's2', ops: [{ op: 'marker.add', args: { id: 'm2', frame: 20 } }] } } },
    });
    const result = mcp.json().result;
    expect(result.isError).toBe(true); expect(JSON.parse(result.content[0].text)).toEqual(refused.json());

    expect((await stale('s3', 2)).statusCode).toBe(200);
    expect((await docOf(app, p.id)).doc.markers.list.map((m: { id: string }) => m.id)).toEqual(['m1', 'm2']);
    const srt = await call(app, 'POST', `/api/projects/${p.id}/texts/import_srt`, { lang: 'KO', srt: '1\n00:00:00,000 --> 00:00:01,000\n가\n', base_version: 0 }, agent);
    expect(srt.statusCode).toBe(200);
  });
});
