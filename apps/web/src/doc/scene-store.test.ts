import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { SceneStore, type SceneApi } from './scene-store';
import type { Scene } from './types';

const t = (num: number, den = 1) => ({ num, den });
const scene = (id: string, rev: number, a: number, b: number): Scene => ({ id, media: 'm1', rev, in_t: t(a), out_t: t(b), label: null, tags: [], by: 'detector', clip_key: null, thumb_key: null, detected_by: 'content' });

describe('씬 경계 쓰기', () => {
  it('경계를 고치다 rev 충돌이면 씬을 다시 읽고 알림을 띄우며 화면의 씬은 서버와 같다', async () => {
    let scenes = [scene('s1', 1, 0, 2), scene('s2', 1, 2, 4)];
    const api: SceneApi = {
      scenes: async () => structuredClone(scenes),
      doc: async () => ({ version: 5 }),
      batch: async () => { throw new ApiError(409, 'Conflict', { conflict: [{ op_index: 0, target_id: 's1', expected_rev: 1, current_rev: 2, current: null }] }); },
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
