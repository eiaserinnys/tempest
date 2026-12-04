import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { EditorStore, type EditorApi } from './editor-store';
import type { Cut, DocView } from './types';

const t = (num: number, den = 1) => ({ num, den });
function cut(rev: number, inSec: number): Cut {
  return { id: 'c1', rev, media: 'm1', scene: 's1', src_in_t: t(inSec), src_out_t: t(inSec + 2), seq_in: 0, seq_out: 50, speed: 1, track: 1, origin: 'scene', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 };
}
function view(version: number, cuts: Cut[]): DocView {
  return {
    version, hold: false,
    doc: {
      schema: 'edit/3', sequence: { w: 1080, h: 1920, fps: t(25), length: 0 }, markers: { beat_grid: null, list: [] }, cuts, slates: [], text_slots: {}, texts: {},
      audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } }, outputs: [], project: { id: 'p1', category: 'c', kind: 'ssy_shorts', title: '숏츠', version, hold: false },
    },
  };
}

function fakeApi(server: { doc: DocView; batch: () => unknown }) {
  const api: EditorApi = {
    doc: async () => structuredClone(server.doc),
    batch: async () => server.batch() as never,
    undo: async () => { throw new Error('unused'); },
    redo: async () => { throw new Error('unused'); },
    setHold: async () => { throw new Error('unused'); },
  };
  return api;
}

describe('편집 문서 쓰기', () => {
  it('rev 충돌이면 문서를 다시 읽고 알림을 띄우며 컷은 서버 문서와 같다', async () => {
    const server = { doc: view(1, [cut(1, 0)]), batch: (): unknown => { throw new ApiError(409, 'Conflict', { conflict: [{ op_index: 0, target_id: 'c1', expected_rev: 1, current_rev: 2, current: null }] }); } };
    const store = new EditorStore('p1', fakeApi(server));
    await store.load();
    server.doc = view(2, [cut(2, 1)]);
    const outcome = await store.apply([{ op: 'cut.slip', target_id: 'c1', expected_rev: 1, args: { delta_t: t(1, 25) } }]);
    expect(outcome).toBe('conflict');
    expect(store.state.version).toBe(2);
    expect(store.state.doc?.cuts).toEqual(server.doc.doc.cuts);
    expect(store.state.notice?.kind).toBe('conflict');
  });

  it('슬립이 원본 끝을 넘어 서버가 거절하면 안내가 뜨고 원본 구간은 그대로다', async () => {
    const server = { doc: view(3, [cut(4, 1)]), batch: (): unknown => { throw new ApiError(400, 'cut.slip: source range ends after the source', { error: 'cut.slip: source range ends after the source', op_index: 0 }); } };
    const store = new EditorStore('p1', fakeApi(server));
    await store.load();
    const outcome = await store.apply([{ op: 'cut.slip', target_id: 'c1', expected_rev: 4, args: { delta_t: t(10) } }]);
    expect(outcome).toBe('rejected');
    expect(store.state.notice?.kind).toBe('slip-limit');
    expect(store.state.doc?.cuts[0].src_in_t).toEqual(t(1));
    expect(store.state.doc?.cuts[0].src_out_t).toEqual(t(3));
  });
});
