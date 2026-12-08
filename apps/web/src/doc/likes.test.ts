import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { LikeStore } from './likes';
import type { Scene } from './types';

const scene: Scene = { id: 's1', media: 'm1', rev: 1, in_t: { num: 0, den: 1 }, out_t: { num: 2, den: 1 }, label: null, tags: [], by: 'detector', clip_key: null, thumb_key: null, detected_by: null, liked: false };

function server() {
  const stored = { liked: false };
  const waiting: { liked: boolean; ok: () => void; fail: () => void }[] = [];
  const sent: boolean[] = [];
  const likeScene = (_id: string, liked: boolean) => new Promise<Scene>((resolve, reject) => {
    sent.push(liked);
    waiting.push({ liked, ok: () => { stored.liked = liked; resolve({ ...scene, liked }); }, fail: () => reject(new ApiError(500, 'probe', {})) });
  });
  const answer = async (how: 'ok' | 'fail' = 'ok') => { waiting.shift()![how](); await new Promise((done) => setTimeout(done)); };
  return { api: { likeScene }, stored, waiting, sent, answer };
}

describe('씬 좋아요', () => {
  it('누르면 응답 전에 값이 바뀐다', () => {
    const { api, stored } = server();
    const store = new LikeStore(api);
    void store.toggle(scene);
    expect(store.of(scene)).toBe(true);
    expect(stored.liked).toBe(false);
  });

  it('응답 전에 세 번 눌러도 요청이 겹치지 않고 서버에 마지막 누름이 남는다', async () => {
    const { api, stored, waiting, sent, answer } = server();
    const store = new LikeStore(api);
    for (let press = 0; press < 3; press += 1) void store.toggle(scene);
    expect(waiting).toHaveLength(1);
    await answer();
    expect(waiting).toHaveLength(0);
    expect([stored.liked, store.of(scene), sent]).toEqual([true, true, [true]]);
    void store.toggle(scene);
    void store.toggle(scene);
    expect(waiting).toHaveLength(1);
    await answer();
    expect(waiting).toHaveLength(1);
    await answer();
    expect([stored.liked, store.of(scene), sent]).toEqual([true, true, [true, false, true]]);
  });

  it('요청이 실패하면 서버가 확인한 값으로 돌아오고 실패를 알린다', async () => {
    const { api, answer } = server();
    const store = new LikeStore(api);
    void store.toggle(scene);
    void store.toggle(scene);
    await answer();
    await answer('fail');
    expect(store.of(scene)).toBe(true);
    expect(store.state.notice?.text).toBe('저장하지 못해 되돌렸어요');
  });
});
