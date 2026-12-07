import { describe, expect, it } from 'vitest';
import { applyOps, checkRevs } from '../../../../packages/edit-doc/src/apply';
import { ApiError } from '../api';
import { moveCut, moveVideoTrack, onCut, slip, trimFree } from '../timeline/ops';
import { EditorStore, type EditorApi } from './editor-store';
import type { Batch, BatchResult, Cut, DocView, Edit, EditDoc, HistoryBatch, Op } from './types';

const ME = 'director@tempest.test';
const FPS = { num: 25, den: 1 };
const CONTEXT = { media: () => ({ duration: 60 }), scene: () => undefined, music: () => undefined };
const t = (num: number, den = 1) => ({ num, den });

function cut(id: string, seqIn: number, track: number): Cut {
  return { id, rev: 1, media: 'm1', scene: null, src_in_t: t(10), src_out_t: t(12), seq_in: seqIn, seq_out: seqIn + 50, speed: 1, track, origin: 'file', slot: null, cell_id: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 };
}

function startView(): DocView {
  return {
    version: 1, hold: false,
    doc: {
      schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: FPS, out_fps: FPS, length: 0 }, markers: { beat_grid: null, list: [] }, cuts: [cut('c1', 0, 1), cut('c2', 200, 2)], cells: [], slates: [], text_slots: {}, texts: {},
      audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], project: { id: 'p1', category: 'c', kind: 'trailer', title: '트레일러', version: 1, hold: false },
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
  view: DocView; history: HistoryBatch[]; received: Batch[]; conflicts: number;
  beforeBatch: (index: number) => Promise<void>; beforeDoc: (view: DocView) => Promise<void>;
  write: (batchId: string, ops: Op[], by: string) => BatchResult; api: EditorApi;
};

function fakeServer(): FakeServer {
  const server: FakeServer = {
    view: startView(),
    history: [],
    received: [],
    conflicts: 0,
    beforeBatch: async () => {},
    beforeDoc: async () => {},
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
        await server.beforeBatch(server.received.length - 1);
        const conflict = checkRevs(server.view.doc as never, body.ops as never);
        if (conflict.length) { server.conflicts += 1; throw new ApiError(409, 'Conflict', { conflict }); }
        return server.write(body.batch_id, body.ops, ME);
      },
      undo: async () => { throw new Error('unused'); },
      redo: async () => { throw new Error('unused'); },
      setHold: async () => { throw new Error('unused'); },
    },
  };
  return server;
}

async function open(server: FakeServer) {
  const store = new EditorStore('p1', ME, server.api, CONTEXT);
  await store.load();
  return store;
}

const cutOf = (doc: EditDoc | null, id: string) => doc!.cuts.find((item) => item.id === id)!;
const moveTo = (id: string, seqIn: number): Edit => onCut(id, (now) => moveCut(now, { track: now.track, slot: null, seqIn }));
const slipFrom = (frames: number) => t(10 * 25 + frames, 25);
const seconds = (value: { num: number; den: number }) => value.num / value.den;

const pressSlip = (store: EditorStore) => store.apply(
  (doc, merged = { amount: 1, presses: 1 }) => onCut('c1', (now) => slip(now, merged.amount, FPS))(doc),
  { merge: 'slip:c1', amount: 1, idle: true },
);

const pressNudge = (store: EditorStore, id: string) => store.apply(
  (doc, merged = { amount: 1, presses: 1 }) => onCut(id, (now) => moveCut(now, { track: now.track, slot: null, seqIn: now.seq_in + merged.amount }))(doc),
  { merge: `nudge:${id}`, amount: 1, idle: true },
);

describe('대기 편집', () => {
  it('저장 응답 전에도 컷 이동, 트림, 슬립, 트랙 순서 변경 결과가 화면 문서에 보인다', async () => {
    const server = fakeServer();
    const answer = gate();
    server.beforeBatch = () => answer.closed;
    const store = await open(server);

    const moved = store.apply(moveTo('c1', 100));
    expect(cutOf(store.state.doc, 'c1').seq_in).toBe(100);
    const trimmed = store.apply(onCut('c2', (now) => trimFree(now, 'out', -10, FPS)));
    expect(cutOf(store.state.doc, 'c2').seq_out).toBe(240);
    const slipped = store.apply(onCut('c2', (now) => slip(now, 5, FPS)));
    expect(seconds(cutOf(store.state.doc, 'c2').src_in_t)).toBeCloseTo(10.2);
    const reordered = store.apply([moveVideoTrack(1, 'up')]);
    expect([cutOf(store.state.doc, 'c1').track, cutOf(store.state.doc, 'c2').track]).toEqual([2, 1]);

    answer.open();
    expect(await Promise.all([moved, trimmed, slipped, reordered])).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(server.conflicts).toBe(0);
    expect(store.state.doc?.cuts).toEqual(server.view.doc.cuts);
  });

  it('같은 컷 슬립 10회 연타는 두 번 이하로 보내고 충돌 없이 10회 합으로 저장한다', async () => {
    const server = fakeServer();
    const store = await open(server);
    const presses = Array.from({ length: 10 }, () => pressSlip(store));
    expect(seconds(cutOf(store.state.doc, 'c1').src_in_t)).toBeCloseTo(seconds(slipFrom(10)));
    await Promise.all(presses);
    expect(server.received.length).toBeLessThanOrEqual(2);
    expect(server.conflicts).toBe(0);
    expect(seconds(cutOf(server.view.doc, 'c1').src_in_t)).toBeCloseTo(seconds(slipFrom(10)));
  });

  it('컷 둘을 번갈아 밀어도 첫 컷의 값이 유실되거나 옛 값으로 돌아가지 않는다', async () => {
    const server = fakeServer();
    const answer = gate();
    server.beforeBatch = () => answer.closed;
    const store = await open(server);
    const seen: number[] = [];
    store.subscribe(() => seen.push(cutOf(store.state.doc, 'c1').seq_in));

    const first = pressNudge(store, 'c1');
    const other = pressNudge(store, 'c2');
    const again = pressNudge(store, 'c1');
    expect(cutOf(store.state.doc, 'c1').seq_in).toBe(2);
    answer.open();
    await Promise.all([first, other, again]);

    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(cutOf(server.view.doc, 'c1').seq_in).toBe(2);
    expect(cutOf(server.view.doc, 'c2').seq_in).toBe(201);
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

    const lost = store.apply(moveTo('c1', 100));
    const kept = store.apply(moveTo('c2', 300));
    expect([cutOf(store.state.doc, 'c1').seq_in, cutOf(store.state.doc, 'c2').seq_in]).toEqual([100, 300]);
    first.open();
    expect(await lost).toBe('failed');
    expect([cutOf(store.state.doc, 'c1').seq_in, cutOf(store.state.doc, 'c2').seq_in]).toEqual([0, 300]);
    expect(store.state.notice?.text).toBe('저장하지 못해 되돌렸어요');
    second.open();
    expect(await kept).toBe('ok');
    expect([cutOf(server.view.doc, 'c1').seq_in, cutOf(server.view.doc, 'c2').seq_in]).toEqual([0, 300]);
  });

  it('저장을 기다리는 동안 남의 새 판이 오면 남의 변경과 미저장 값이 함께 보인다', async () => {
    const server = fakeServer();
    const answer = gate();
    server.beforeBatch = () => answer.closed;
    const store = await open(server);

    const mine = store.apply(moveTo('c1', 100));
    const theirs = server.write('b_other', [{ op: 'cut.set_opacity', target_id: 'c2', args: { opacity: 0.5 } }], 'agent:helper');
    await store.remote({ ...theirs, by: 'agent:helper' });
    expect([cutOf(store.state.doc, 'c1').seq_in, cutOf(store.state.doc, 'c2').opacity]).toEqual([100, 0.5]);
    answer.open();
    expect(await mine).toBe('ok');
    expect([cutOf(server.view.doc, 'c1').seq_in, cutOf(server.view.doc, 'c2').opacity]).toEqual([100, 0.5]);
  });

  it('저장 뒤 다시 읽기가 실패해도 값이 되튀지 않고 다음 편집이 충돌 없이 저장된다', async () => {
    const server = fakeServer();
    const store = await open(server);
    server.beforeDoc = async () => { throw new Error('offline'); };

    expect(await store.apply(onCut('c1', (now) => slip(now, 1, FPS)))).toBe('ok');
    expect(seconds(cutOf(store.state.doc, 'c1').src_in_t)).toBeCloseTo(seconds(slipFrom(1)));
    expect(await store.apply(onCut('c1', (now) => slip(now, 1, FPS)))).toBe('ok');
    expect(server.conflicts).toBe(0);
    expect(seconds(cutOf(store.state.doc, 'c1').src_in_t)).toBeCloseTo(seconds(slipFrom(2)));
    expect(seconds(cutOf(server.view.doc, 'c1').src_in_t)).toBeCloseTo(seconds(slipFrom(2)));
  });

  it('늦게 도착한 낮은 판 응답은 더 새 확정과 미저장 값을 덮지 않는다', async () => {
    const server = fakeServer();
    const answer = gate();
    server.beforeBatch = () => answer.closed;
    const store = await open(server);
    const mine = store.apply(moveTo('c1', 100));
    await until(() => server.received.length === 1);

    const late = gate();
    server.beforeDoc = (view) => (view.version === 2 ? late.closed : Promise.resolve());
    server.write('b_old', [{ op: 'cut.set_opacity', target_id: 'c2', args: { opacity: 0.5 } }], 'agent:helper');
    const slow = store.load();
    server.write('b_new', [{ op: 'cut.set_opacity', target_id: 'c2', args: { opacity: 0.25 } }], 'agent:helper');
    await store.load();
    late.open();
    await slow;

    expect([store.state.version, cutOf(store.state.doc, 'c2').opacity, cutOf(store.state.doc, 'c1').seq_in]).toEqual([3, 0.25, 100]);
    answer.open();
    await mine;
  });
});
