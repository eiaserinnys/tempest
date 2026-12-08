import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { sceneOrStripThumb } from '../library/scene-tile';
import { cutThumb } from '../timeline/data';
import { SceneStore, type SceneApi } from './scene-store';
import type { Cut, HistoryBatch, MediaDetail, Op, Scene } from './types';

const t = (num: number, den = 1) => ({ num, den });
const scene = (id: string, rev: number, a: number, b: number): Scene => ({ id, media: 'm1', rev, in_t: t(a), out_t: t(b), label: null, tags: [], by: 'detector', clip_key: null, thumb_key: null, detected_by: 'content', liked: false });

describe('씬 경계 쓰기', () => {
  it('경계를 고치다 rev 충돌이면 씬을 다시 읽고 알림을 띄우며 화면의 씬은 서버와 같다', async () => {
    let scenes = [scene('s1', 1, 0, 2), scene('s2', 1, 2, 4)];
    const api: SceneApi = {
      scenes: async () => structuredClone(scenes),
      doc: async () => ({ version: 5 }),
      batch: async () => { throw new ApiError(409, 'Conflict', { conflict: [{ op_index: 0, target_id: 's1', expected_rev: 1, current_rev: 2, current: null }] }); },
      history: async () => ({ batches: [] }), undo: async () => ({ version: 5, batch_id: 'u' }), redo: async () => ({ version: 5, batch_id: 'r' }),
    };
    const store = new SceneStore('m1', 'p1', api);
    await store.load();
    scenes = [scene('s1', 2, 0, 3), scene('s2', 2, 3, 4)];
    const outcome = await store.moveBoundary('s1', 's2', t(5, 2));
    expect(outcome).toBe('conflict');
    expect(store.state.scenes).toEqual(scenes);
    expect(store.state.notice?.kind).toBe('conflict');
  });
});

const entry = (batch_id: string, kind: HistoryBatch['kind'], undone_by: string | null = null): HistoryBatch => ({ batch_id, kind, name: null, version: 1, by: 'me', at: '', op_count: 1, undoable: false, undo_of: null, undone_by });

function recording(history: HistoryBatch[] = []) {
  const calls: unknown[][] = [];
  let sent = 0;
  const api: SceneApi = {
    scenes: async () => [scene('s1', 1, 0, 2), scene('s2', 1, 2, 4), scene('s3', 1, 4, 6)],
    doc: async () => ({ version: 1 }),
    batch: async (_project, body) => { calls.push(['batch', body.ops]); return { version: 2, batch_id: `a${++sent}`, applied: [] }; },
    history: async () => ({ batches: history }),
    undo: async (_project, body) => { calls.push(['undo', body.batch_id]); history.unshift(entry(`u-${body.batch_id}`, 'undo')); return { version: 3, batch_id: `u-${body.batch_id}` }; },
    redo: async () => { const next = history.find((item) => item.kind === 'undo' && !item.undone_by)!; next.undone_by = 'r'; calls.push(['redo', next.batch_id]); return { version: 4, batch_id: `r-${next.batch_id}` }; },
  };
  return { api, calls, history };
}

describe('씬 편집 되돌리기와 다시 실행', () => {
  it('이 화면이 보낸 묶음만 늦은 것부터 되돌리고 같은 순서로 다시 실행한다', async () => {
    const { api, calls } = recording([entry('남의 것', 'apply')]);
    const store = new SceneStore('m1', 'p1', api);
    await store.load();
    expect([store.state.canUndo, store.state.canRedo]).toEqual([false, false]);
    await store.mergeBoundary(1);
    expect(calls[0]).toEqual(['batch', [{ op: 'scene.merge', target_id: 's2', expected_rev: 1, args: { other_id: 's3' } }]]);
    await store.split('s1', t(1));
    await store.undo();
    await store.undo();
    await store.undo();
    expect(calls.slice(2)).toEqual([['undo', 'a2'], ['undo', 'a1']]);
    expect([store.state.canUndo, store.state.canRedo]).toEqual([false, true]);
    await store.redo();
    expect(calls.at(-1)).toEqual(['redo', 'u-a1']);
    expect([store.state.canUndo, store.state.canRedo]).toEqual([true, true]);
    await store.split('s1', t(1));
    expect(store.state.canRedo).toBe(false);
  });

  it('다시 실행할 차례가 남의 되돌리기면 보내지 않고 알린다', async () => {
    const { api, calls, history } = recording();
    const store = new SceneStore('m1', 'p1', api);
    await store.load();
    store.recordBatch('single');
    await store.undo();
    history.unshift(entry('남의 되돌리기', 'undo'));
    await store.redo();
    expect(calls).toEqual([['undo', 'single']]);
    expect(store.state.canRedo).toBe(false);
    expect(store.state.notice?.kind).toBe('conflict');
  });

  it('뒤에 다른 변경이 겹치면 덮어쓰지 않고 알린다', async () => {
    const { api, calls } = recording();
    api.undo = async (_project, body) => { calls.push(['undo', body.batch_id, body.confirm ?? false]); return { needs_confirm: true, batch_id: body.batch_id!, overwrites: [] }; };
    const store = new SceneStore('m1', 'p1', api);
    await store.load();
    store.recordBatch('a1');
    await store.undo();
    expect(calls).toEqual([['undo', 'a1', false]]);
    expect([store.state.canUndo, store.state.canRedo]).toEqual([false, false]);
    expect(store.state.notice?.kind).toBe('conflict');
  });
});

describe('씬 나누기 중복 요청', () => {
  it('저장이 끝나기 전에 같은 자리에서 다시 나누라고 해도 한 번만 보낸다', async () => {
    const { api, calls } = recording();
    let scenes = [scene('s1', 1, 0, 4)];
    const send = api.batch;
    api.scenes = async () => scenes;
    api.batch = async (project, body) => { scenes = [scene('s1', 2, 0, 1), scene('s9', 1, 1, 4)]; return send(project, body); };
    const store = new SceneStore('m1', 'p1', api);
    await store.load();
    const outcomes = await Promise.all([store.split('s1', t(1)), store.split('s1', t(1))]);
    expect(outcomes).toEqual(['ok', 'rejected']);
    expect(calls).toHaveLength(1);
  });
});

describe('경계가 바뀐 뒤의 썸네일', () => {
  const views = { proxy_url: null, pts_url: null, thumbs: [{ t: 1, url: 'strip-1' }, { t: 5, url: 'strip-5' }], scenes: [{ id: 's1', clip_url: null, thumb_url: 'old-s1' }, { id: 's2', clip_url: null, thumb_url: 'thumb-s2' }] };
  const detail = { kind: 'video', url: null, views } as unknown as MediaDetail;
  const cut = { id: 'c', media: 'm1', scene: 's1', src_in_t: t(5) } as unknown as Cut;

  it('컷이 가리키던 씬이 이제 컷의 시작을 담지 않으면 담는 씬이나 1초 썸네일을 쓴다', () => {
    const moved = [scene('s1', 2, 0, 3), { ...scene('s2', 2, 3, 8), thumb_key: 'k' }];
    expect(cutThumb(cut, detail, moved)).toBe('thumb-s2');
    expect(cutThumb(cut, detail, [scene('s1', 2, 0, 3)])).toBe('strip-5');
    expect(cutThumb(cut, detail, [scene('s1', 1, 4, 8)])).toBe('old-s1');
  });

  it('새 썸네일이 아직 없는 씬은 낡은 그림 대신 가운데의 1초 썸네일을 쓴다', () => {
    expect(sceneOrStripThumb(views, scene('s1', 2, 4, 6))).toBe('strip-5');
    expect(sceneOrStripThumb(views, { ...scene('s1', 2, 4, 6), thumb_key: 'k' })).toBe('old-s1');
  });
});

const FPS = t(25);
const frame = (value: number) => t(value, 25);
const frameOf = (time: { num: number; den: number }) => Math.round((time.num * 25) / time.den);
const spans = (scenes: Scene[]) => scenes.map((item) => [item.id, frameOf(item.in_t), frameOf(item.out_t)]);

function gate() {
  let open!: () => void;
  const closed = new Promise<void>((resolve) => { open = resolve; });
  return { closed, open };
}
const until = async (done: () => boolean) => { while (!done()) await new Promise((resolve) => setTimeout(resolve, 5)); };

function sceneServer() {
  const server = {
    scenes: [scene('s1', 1, 0, 2), scene('s2', 1, 2, 4), scene('s3', 1, 4, 6)],
    received: [] as Op[][],
    conflicts: 0,
    version: 1,
    beforeBatch: async (_index: number): Promise<void> => {},
    beforeScenes: async (_scenes: Scene[]): Promise<void> => {},
    api: undefined as unknown as SceneApi,
  };
  const write = (op: Op) => {
    const target = server.scenes.find((item) => item.id === op.target_id)!;
    const args = op.args as { in_t?: Scene['in_t']; out_t?: Scene['out_t']; at_t?: Scene['in_t']; label?: string | null; tags?: string[] };
    const changed = (fields: Partial<Scene>) => {
      const moved = 'in_t' in fields || 'out_t' in fields;
      server.scenes = server.scenes.map((item) => item.id === target.id ? { ...item, ...fields, rev: item.rev + 1, ...(moved ? { clip_key: null, thumb_key: null } : {}) } : item);
    };
    if (op.op !== 'scene.split') return changed(args);
    changed({ out_t: args.at_t! });
    server.scenes.splice(server.scenes.findIndex((item) => item.id === target.id) + 1, 0, { ...target, id: 's9', rev: 1, in_t: args.at_t! });
  };
  server.api = {
    scenes: async () => { const seen = structuredClone(server.scenes); await server.beforeScenes(seen); return seen; },
    doc: async () => ({ version: server.version }),
    batch: async (_project, body) => {
      server.received.push(body.ops);
      await server.beforeBatch(server.received.length - 1);
      if (body.ops.some((op) => server.scenes.find((item) => item.id === op.target_id)?.rev !== op.expected_rev)) {
        server.conflicts += 1;
        throw new ApiError(409, 'Conflict', { conflict: [] });
      }
      body.ops.forEach(write);
      return { version: ++server.version, batch_id: body.batch_id, applied: [] };
    },
    history: async () => ({ batches: [] }), undo: async () => ({ version: 1, batch_id: 'u' }), redo: async () => ({ version: 1, batch_id: 'r' }),
  };
  return server;
}

async function opened(server: ReturnType<typeof sceneServer>) {
  const store = new SceneStore('m1', 'p1', server.api);
  await store.load();
  return store;
}

describe('씬 경계의 대기 편집', () => {
  it('경계를 놓으면 저장 응답 전에도 이웃 두 씬에 새 경계가 보인다', async () => {
    const server = sceneServer();
    const hold = gate();
    server.beforeBatch = () => hold.closed;
    const store = await opened(server);
    const saved = store.moveBoundary('s1', 's2', frame(60));
    expect(spans(store.state.scenes).slice(0, 2)).toEqual([['s1', 0, 60], ['s2', 60, 100]]);
    hold.open();
    expect(await saved).toBe('ok');
    expect(spans(store.state.scenes).slice(0, 2)).toEqual([['s1', 0, 60], ['s2', 60, 100]]);
    expect(spans(server.scenes)).toEqual(spans(store.state.scenes));
  });

  it('같은 경계를 화살표로 10번 밀면 묶음 2개 이하로 가고 충돌 없이 10프레임이 저장된다', async () => {
    const server = sceneServer();
    const store = await opened(server);
    const presses = Array.from({ length: 10 }, () => store.nudgeBoundary('s1', 's2', 1, FPS));
    expect(spans(store.state.scenes)[0]).toEqual(['s1', 0, 60]);
    await Promise.all(presses);
    expect(server.received.length).toBeLessThanOrEqual(2);
    expect(server.conflicts).toBe(0);
    expect(spans(server.scenes).slice(0, 2)).toEqual([['s1', 0, 60], ['s2', 60, 100]]);
    expect(spans(store.state.scenes)).toEqual(spans(server.scenes));
    expect(store.state.notice).toBeNull();
  });

  it('늦게 도착한 먼저 시작한 씬 목록 응답은 더 새 목록을 덮지 않는다', async () => {
    const server = sceneServer();
    const store = await opened(server);
    const slow = gate();
    server.beforeScenes = () => slow.closed;
    const first = store.load();
    server.beforeScenes = async () => {};
    server.scenes = server.scenes.map((item) => item.id === 's1' ? { ...item, rev: 2, label: '새 라벨' } : item);
    await store.load();
    slow.open();
    await first;
    expect(store.state.scenes[0].label).toBe('새 라벨');
  });

  it('저장이 500이면 그 편집만 되돌아가 알리고 뒤의 다른 경계 편집은 남아 저장된다', async () => {
    const server = sceneServer();
    const second = gate();
    server.beforeBatch = async (index) => {
      if (index === 0) throw new ApiError(500, 'Internal Server Error', {});
      await second.closed;
    };
    const store = await opened(server);
    const failed = store.moveBoundary('s1', 's2', frame(60));
    const kept = store.moveBoundary('s2', 's3', frame(110));
    expect(spans(store.state.scenes)).toEqual([['s1', 0, 60], ['s2', 60, 110], ['s3', 110, 150]]);
    expect(await failed).toBe('failed');
    await until(() => server.received.length === 2);
    expect(spans(store.state.scenes)).toEqual([['s1', 0, 50], ['s2', 50, 110], ['s3', 110, 150]]);
    expect(store.state.notice?.text).toBe('저장하지 못해 되돌렸어요');
    second.open();
    expect(await kept).toBe('ok');
    expect(spans(server.scenes)).toEqual([['s1', 0, 50], ['s2', 50, 110], ['s3', 110, 150]]);
  });

  it('저장을 기다리는 동안 클립과 썸네일이 새로 와도 미저장 경계는 남고 새 키가 보인다', async () => {
    const server = sceneServer();
    const hold = gate();
    server.beforeBatch = () => hold.closed;
    const store = await opened(server);
    const saved = store.moveBoundary('s1', 's2', frame(60));
    server.scenes = server.scenes.map((item) => item.id === 's3' ? { ...item, clip_key: 'clip-3', thumb_key: 'thumb-3' } : item);
    await store.load();
    expect(spans(store.state.scenes).slice(0, 2)).toEqual([['s1', 0, 60], ['s2', 60, 100]]);
    expect([store.state.scenes[2].clip_key, store.state.scenes[2].thumb_key]).toEqual(['clip-3', 'thumb-3']);
    hold.open();
    await saved;
  });

  it('나누기 직후 이어진 편집은 나누기와 재조회 뒤의 씬 목록 기준으로 보낸다', async () => {
    const server = sceneServer();
    const hold = gate();
    server.beforeBatch = async (index) => { if (index === 0) await hold.closed; };
    const store = await opened(server);
    const split = store.split('s1', frame(25));
    const nudged = store.nudgeBoundary('s1', 's2', 1, FPS);
    expect(spans(store.state.scenes).slice(0, 2)).toEqual([['s1', 0, 51], ['s2', 51, 100]]);
    await until(() => server.received.length === 1);
    hold.open();
    expect([await split, await nudged]).toEqual(['ok', 'ok']);
    expect(server.received[1].map((op) => [op.target_id, op.expected_rev])).toEqual([['s9', 1], ['s2', 1]]);
    expect(server.conflicts).toBe(0);
    expect(spans(store.state.scenes)).toEqual([['s1', 0, 25], ['s9', 25, 51], ['s2', 51, 100], ['s3', 100, 150]]);
  });
});
