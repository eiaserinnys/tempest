import { describe, expect, it } from 'vitest';
import { applyOps, checkRevs } from '../../../../packages/edit-doc/src/apply';
import { ApiError } from '../api';
import type { Batch, BatchResult, Cut, DocView, EditDoc, HistoryBatch, Op } from '../doc/types';
import { layoutFor, layoutOf } from './layouts';
import { cuesOf } from './local-ops';
import { ShortsStore, type ShortsApi } from './store';

const ME = 'director@tempest.test';
const FPS = { num: 25, den: 1 };
const CONTEXT = { media: () => ({ duration: 60 }), scene: () => undefined, music: () => undefined };
const t = (num: number, den = 1) => ({ num, den });

function cut(id: string, seqIn: number): Cut {
  return { id, rev: 1, media: 'm1', scene: null, src_in_t: t(10), src_out_t: t(12), seq_in: seqIn, seq_out: seqIn + 50, speed: 1, track: 1, origin: 'file', slot: null, cell_id: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 };
}

function startView(): DocView {
  return {
    version: 1, hold: false,
    doc: {
      schema: 'edit/3', sequence: { w: 1080, h: 1920, fps: FPS, out_fps: FPS, length: 0 }, markers: { beat_grid: null, list: [] }, cuts: [cut('c1', 0), cut('c2', 50)], cells: [], slates: [], text_slots: {},
      texts: { KO: [{ id: 't1', rev: 1, seq_in: 0, seq_out: 40, text: '첫 자막', slot: null, pos: null, size: null, color: null }] },
      audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], project: { id: 'p1', category: 'c', kind: 'ssy_shorts', title: '숏츠', version: 1, hold: false },
    },
  };
}

function gate() {
  let open!: () => void;
  const closed = new Promise<void>((resolve) => { open = resolve; });
  return { closed, open };
}

const until = async (done: () => boolean) => { while (!done()) await new Promise((resolve) => setTimeout(resolve, 5)); };

type FakeServer = {
  view: DocView; history: HistoryBatch[]; received: Batch[]; conflicts: number; undos: number; log: string[];
  beforeBatch: (index: number) => Promise<void>; beforeDoc: (view: DocView) => Promise<void>; beforeUndo: () => Promise<void>;
  undoOps: Op[];
  write: (batchId: string, ops: Op[], by: string) => BatchResult; api: ShortsApi;
};

function fakeServer(): FakeServer {
  const server: FakeServer = {
    view: startView(), history: [], received: [], conflicts: 0, undos: 0, log: [], undoOps: [],
    beforeBatch: async () => {},
    beforeDoc: async () => {},
    beforeUndo: async () => {},
    write(batchId, ops, by) {
      const version = server.view.version + 1;
      server.view = { ...server.view, version, doc: applyOps(server.view.doc as never, ops as never, CONTEXT).doc as unknown as EditDoc };
      server.history = [{ batch_id: batchId, kind: 'apply', name: null, version, by, at: '', op_count: ops.length, undoable: true, undo_of: null, undone_by: null }, ...server.history];
      return { version, batch_id: batchId, applied: [] };
    },
    api: {
      doc: async () => { const view = structuredClone(server.view); await server.beforeDoc(view); return view; },
      history: async () => ({ batches: server.history }),
      batch: async (_project, body) => {
        server.received.push(body);
        server.log.push('batch');
        await server.beforeBatch(server.received.length - 1);
        const conflict = checkRevs(server.view.doc as never, body.ops as never);
        if (conflict.length) { server.conflicts += 1; throw new ApiError(409, 'Conflict', { conflict }); }
        return server.write(body.batch_id, body.ops, ME);
      },
      undo: async () => {
        server.undos += 1;
        await server.beforeUndo();
        const result = server.write('b_undo', server.undoOps, ME);
        server.log.push('undone');
        return result;
      },
      redo: async () => { throw new Error('unused'); },
      setHold: async () => { throw new Error('unused'); },
    },
  };
  return server;
}

function memoryStorage(): Storage {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } as Storage;
}

async function open(server: FakeServer) {
  const store = new ShortsStore('p1', ME, server.api, memoryStorage(), CONTEXT);
  await store.load();
  return store;
}

const cutOf = (doc: EditDoc | null, id: string) => doc!.cuts.find((item) => item.id === id)!;
const textOf = (doc: EditDoc | null) => cuesOf(doc!).KO[0].text;
const saved = (store: ShortsStore) => until(() => !store.state.saving);
const center = (store: ShortsStore, id: string, x: number) => store.edit([{ op: 'cut.set_motion', target_id: id, args: { pos: [x, 0.5] } }]);
const square = (store: ShortsStore, id: string) => store.edit([{ op: 'cut.set_layout', target_id: id, args: { layout: layoutFor('square', store.state.doc!.sequence, cutOf(store.state.doc, id)) } }]);
const caption = (store: ShortsStore, text: string) => store.edit([{ op: 'text.update', target_id: 't1', args: { text } }]);
const shown = (doc: EditDoc | null) => [cutOf(doc, 'c1').motion.pos[0], layoutOf(cutOf(doc, 'c1'))?.preset ?? null, textOf(doc)];

describe('숏츠 대기 편집', () => {
  it('저장 응답 전에도 중심값, 배치, 자막 연속 편집이 보이고 다시 읽기가 안 돼도 409 없이 저장된다', async () => {
    const server = fakeServer();
    const answer = gate();
    server.beforeBatch = () => answer.closed;
    const store = await open(server);
    server.beforeDoc = async () => { throw new Error('offline'); };

    center(store, 'c1', 0.3);
    square(store, 'c1');
    center(store, 'c1', 0.35);
    caption(store, '고친 자막');
    expect(shown(store.state.doc)).toEqual([0.35, 'square', '고친 자막']);

    answer.open();
    await saved(store);
    expect(server.conflicts).toBe(0);
    expect(shown(server.view.doc)).toEqual([0.35, 'square', '고친 자막']);
    expect(shown(store.state.doc)).toEqual([0.35, 'square', '고친 자막']);

    center(store, 'c1', 0.4);
    await saved(store);
    expect(server.conflicts).toBe(0);
    expect(cutOf(server.view.doc, 'c1').motion.pos[0]).toBe(0.4);
    expect(store.state.notice).toBeNull();
  });

  it('먼저 시작한 다시 읽기가 늦게 와도 더 새 확정을 덮지 않는다', async () => {
    const server = fakeServer();
    const store = await open(server);

    const late = gate();
    server.beforeDoc = (view) => (view.version === 2 ? late.closed : Promise.resolve());
    server.write('b_old', [{ op: 'text.update', target_id: 't1', args: { text: '옛 판' } }], 'agent:helper');
    const slow = store.load();
    server.write('b_new', [{ op: 'text.update', target_id: 't1', args: { text: '새 판' } }], 'agent:helper');
    await store.load();
    late.open();
    await slow;

    expect([store.state.version, textOf(store.state.doc)]).toEqual([3, '새 판']);
    center(store, 'c1', 0.3);
    await saved(store);
    expect(server.conflicts).toBe(0);
  });

  it('저장이 500이면 그 편집만 빠지고 알리며, 뒤의 다른 편집은 남아 저장된다', async () => {
    const server = fakeServer();
    const first = gate();
    const second = gate();
    server.beforeBatch = async (index) => {
      if (index === 0) { await first.closed; throw new ApiError(500, 'Internal Server Error', {}); }
      await second.closed;
    };
    const store = await open(server);

    center(store, 'c1', 0.3);
    caption(store, '남는 자막');
    first.open();
    await until(() => store.state.notice !== null);
    expect(store.state.notice?.text).toBe('저장하지 못해 되돌렸어요');
    expect(shown(store.state.doc)).toEqual([0.5, null, '남는 자막']);
    second.open();
    await saved(store);
    expect(shown(server.view.doc)).toEqual([0.5, null, '남는 자막']);
    expect(shown(store.state.doc)).toEqual([0.5, null, '남는 자막']);
  });

  it('되돌리기 직후의 편집은 되돌리기 응답 뒤에 보내고 두 결과가 모두 남는다', async () => {
    const server = fakeServer();
    const store = await open(server);
    center(store, 'c1', 0.3);
    await saved(store);
    server.undoOps = [{ op: 'cut.set_motion', target_id: 'c1', args: { pos: [0.5, 0.5] } }];
    const answer = gate();
    server.beforeUndo = () => answer.closed;

    const undone = store.undoMine();
    square(store, 'c1');
    await until(() => server.undos === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(server.log).toEqual(['batch']);
    answer.open();
    await undone;
    await saved(store);

    expect(server.log).toEqual(['batch', 'undone', 'batch']);
    expect(server.conflicts).toBe(0);
    expect(shown(server.view.doc)).toEqual([0.5, 'square', '첫 자막']);
    expect(shown(store.state.doc)).toEqual([0.5, 'square', '첫 자막']);
  });
});
