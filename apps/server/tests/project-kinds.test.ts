import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { agent, call, director, project, setup, teardown, type App } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
const F60 = t(60000, 1001);
const LONGFORM = { w: 1920, h: 1080, fps: F60, out_fps: F60 };
const SHORTS = { w: 1080, h: 1920, fps: F60, out_fps: F60 };

type Kind = { id?: string; name: string; sequence: typeof LONGFORM; projects?: number };
const kindsOf = async (app: App) => (await call(app, 'GET', '/api/project-kinds')).json() as Required<Kind>[];
const put = (app: App, kinds: Kind[]) => call(app, 'PUT', '/api/project-kinds', { kinds: kinds.map(({ projects: _projects, ...kind }) => kind) }, director);
const sequenceOf = async (app: App, id: string) => (await call(app, 'GET', `/api/projects/${id}/doc`)).json().doc.sequence;

type Seeded = { id: string; kind: string; sequence?: typeof LONGFORM & { length: number } };
const seedBefore007 = (projects: Seeded[]) => (file: string) => {
  const db = new DatabaseSync(file); const dir = new URL('../migrations/', import.meta.url);
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql') && f < '007').sort()) {
    db.exec(readFileSync(new URL(name, dir), 'utf8')); db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name);
  }
  db.exec("INSERT INTO categories (id, name, created_by) VALUES ('cat', 'c', 'seed')");
  for (const item of projects) {
    db.prepare("INSERT INTO projects (id, category_id, kind, title, status) VALUES (?, 'cat', ?, ?, 'open')").run(item.id, item.kind, item.id);
    if (!item.sequence) continue;
    const doc = { schema: 'edit/3', sequence: item.sequence, markers: { beat_grid: null, list: [] }, cuts: [], slates: [], text_slots: {}, texts: { EN: [], KO: [] }, audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [] };
    db.prepare('INSERT INTO edit_docs (project_id, version, json) VALUES (?, 3, ?)').run(item.id, JSON.stringify(doc));
  }
  db.close();
};

describe('project kinds', () => {
  it('T1: a new database starts with longform and shorts in that order', async () => {
    const app = setup();
    const response = await call(app, 'GET', '/api/project-kinds');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([
      { id: 'longform', name: '롱폼', sequence: LONGFORM, projects: 0 },
      { id: 'shorts', name: '숏츠', sequence: SHORTS, projects: 0 },
    ]);
  });

  it('T2: 007 moves the four old kinds and leaves stored documents alone', async () => {
    const old = [
      { id: 'a', kind: 'trailer', sequence: { w: 2560, h: 1440, fps: F60, out_fps: F60, length: 0 } },
      { id: 'b', kind: 'promo_fhd', sequence: { w: 1920, h: 1080, fps: F60, out_fps: F60, length: 0 } },
      { id: 'c', kind: 'eb_shorts', sequence: { w: 1080, h: 1920, fps: F60, out_fps: F60, length: 0 } },
      { id: 'd', kind: 'ssy_shorts', sequence: { w: 1080, h: 1920, fps: t(50), out_fps: t(25), length: 0 } },
    ];
    const app = setup({ seed: seedBefore007(old) });
    const rows = (await call(app, 'GET', '/api/projects')).json() as { id: string; kind: string }[];
    expect(Object.fromEntries(rows.map((row) => [row.id, row.kind]))).toEqual({ a: 'longform', b: 'longform', c: 'shorts', d: 'shorts' });
    for (const item of old) expect(await sequenceOf(app, item.id)).toEqual(item.sequence);
  });

  it('T3: PUT renames, adds and changes presets, and only new projects take the new values', async () => {
    const app = setup(); const before = await project(app, 'old', 'shorts');
    const [longform, shorts] = await kindsOf(app);
    const tall = { w: 1080, h: 1350, fps: t(50), out_fps: t(25) };
    const changed = { w: 720, h: 1280, fps: t(60), out_fps: t(30) };
    const saved = await put(app, [{ ...longform, name: '  본편  ' }, { ...shorts, sequence: changed }, { name: '세로 4:5', sequence: tall }]);
    expect(saved.statusCode).toBe(200);
    const list = await kindsOf(app);
    expect(list.map((kind) => [kind.name, kind.sequence, kind.projects])).toEqual([['본편', LONGFORM, 0], ['숏츠', changed, 1], ['세로 4:5', tall, 0]]);
    expect(list.slice(0, 2).map((kind) => kind.id)).toEqual(['longform', 'shorts']);
    const made = await project(app, 'new', list[2].id);
    expect(await sequenceOf(app, made.id)).toEqual({ ...tall, length: 0 });
    expect(await sequenceOf(app, before.id)).toEqual({ ...SHORTS, length: 0 });
  });

  it('T4: refused lists leave the stored list as it was', async () => {
    const app = setup(); await project(app, 'used', 'shorts');
    const before = await kindsOf(app); const [longform, shorts] = before;
    const used = await put(app, [longform]);
    expect(used.statusCode).toBe(409);
    expect(used.json().error).toContain('숏츠');
    const resized = (w: number, h: number) => [{ ...longform, sequence: { ...LONGFORM, w, h } }, shorts];
    const refused: Kind[][] = [
      [], [longform, { ...shorts, name: ' 롱폼 ' }], resized(1921, 1080), resized(1920, 126), resized(7682, 1080),
      [{ ...longform, name: '   ' }, shorts], [{ ...longform, name: '가'.repeat(21) }, shorts],
      [{ ...longform, sequence: { ...LONGFORM, out_fps: t(0) } }, shorts],
    ];
    for (const list of refused) expect((await put(app, list)).statusCode, JSON.stringify(list)).toBe(400);
    expect(await kindsOf(app)).toEqual(before);
  });

  it('T5: project_create takes a kind id or name, and project_kind_list is the GET list', async () => {
    const app = setup();
    const category = (await call(app, 'POST', '/api/categories', { name: 'c' })).json();
    const tool = async (name: string, args: object) => (await app.inject({
      method: 'POST', url: '/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      headers: { ...agent, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    })).json().result as { isError?: boolean; content: { text: string }[] };
    for (const kind of ['shorts', '숏츠']) {
      const made = await tool('project_create', { category_id: category.id, kind, title: kind });
      expect(made.isError).toBeUndefined();
      expect(JSON.parse(made.content[0].text).kind).toBe('shorts');
    }
    const refused = await tool('project_create', { category_id: category.id, kind: '없는 종류', title: 'x' });
    expect(refused.isError).toBe(true);
    for (const word of ['longform', '롱폼', 'shorts', '숏츠']) expect(refused.content[0].text).toContain(word);
    const listed = await tool('project_kind_list', {});
    expect(listed.isError).toBeUndefined();
    expect(JSON.parse(listed.content[0].text)).toEqual(await kindsOf(app));
  });

  it('T6: project rows carry the document sequence, or the kind preset while there is no document', async () => {
    const stored = { w: 2560, h: 1440, fps: t(50), out_fps: t(25) };
    const app = setup({ seed: seedBefore007([{ id: 'a', kind: 'trailer', sequence: { ...stored, length: 0 } }, { id: 'b', kind: 'ssy_shorts' }]) });
    const rows = (await call(app, 'GET', '/api/projects')).json() as { id: string; sequence: unknown }[];
    expect(Object.fromEntries(rows.map((row) => [row.id, row.sequence]))).toEqual({ a: stored, b: SHORTS });
  });
});
