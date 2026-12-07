import { describe, expect, it } from 'vitest';
import { arrived, loadStep, needsBuffering, videoReady, within, type VideoState } from './preview-seek';

const HALF_FRAME = 0.02;
const video = (rest: Partial<VideoState> = {}): VideoState => ({ readyState: 4, seeking: false, ended: false, paused: true, currentTime: 1, duration: 2, ...rest });
const target = (time = 1, url = 'u1') => ({ item: 'c1', media: 'm1', url, time });

describe('미리보기 재탐색 판정', () => {
  it('메타를 받기 전이거나 탐색 중이면 같은 목표를 다시 탐색하지 않는다', () => {
    expect(loadStep(target(), target(), video({ readyState: 0, currentTime: 0, duration: NaN }), HALF_FRAME, HALF_FRAME)).toBe('keep');
    expect(loadStep(target(), target(), video({ seeking: true, currentTime: 0 }), HALF_FRAME, HALF_FRAME)).toBe('keep');
  });

  it('원본 길이를 넘는 목표는 끝으로 자르고, 끝에 닿았으면 다시 탐색하지 않는다', () => {
    expect(within(video(), 2.5)).toBe(2);
    expect(within(video(), -1)).toBe(0);
    expect(arrived(video({ currentTime: 1.97 }), 2.5, HALF_FRAME)).toBe(true);
    expect(loadStep(target(2.5), target(2.5), video({ currentTime: 1.97, ended: false }), HALF_FRAME, HALF_FRAME)).toBe('keep');
  });

  it('목표가 바뀌면 새 탐색, 같은 목표에서 벗어났으면 다시 탐색이다', () => {
    expect(loadStep(target(1), target(1.5), video(), HALF_FRAME, HALF_FRAME)).toBe('new');
    expect(loadStep(null, target(1), video(), HALF_FRAME, HALF_FRAME)).toBe('new');
    expect(loadStep(target(1), target(1), video({ currentTime: 0.5 }), HALF_FRAME, HALF_FRAME)).toBe('again');
  });

  it('버퍼를 채우려고 틀어 둔 영상이 조금 앞선 것은 다시 탐색하지 않는다', () => {
    expect(loadStep(target(1), target(1), video({ paused: false, currentTime: 1.05 }), HALF_FRAME, 0.15)).toBe('keep');
  });
});

describe('미리보기 준비 판정', () => {
  it('재생 중에도 끝에 닿은 영상은 현재 화면만 있어도 준비다', () => {
    expect(videoReady(video({ readyState: 2, currentTime: 1.98 }), true, HALF_FRAME)).toBe(true);
    expect(videoReady(video({ readyState: 2, currentTime: 2, ended: true }), true, HALF_FRAME)).toBe(true);
    expect(videoReady(video({ readyState: 2, currentTime: 2, seeking: true }), true, HALF_FRAME)).toBe(false);
  });

  it('끝이 아닌데 현재 화면만 있으면 재생 중에는 버퍼를 채우도록 틀어 둔다', () => {
    const stalled = video({ readyState: 2 });
    expect(videoReady(stalled, true, HALF_FRAME)).toBe(false);
    expect(needsBuffering(stalled, true, false)).toBe(true);
    expect(needsBuffering(stalled, true, true)).toBe(true);
    expect(needsBuffering(stalled, false, false)).toBe(false);
    expect(needsBuffering(video({ readyState: 1 }), false, true)).toBe(false);
    expect(needsBuffering(video({ readyState: 2, ended: true }), true, false)).toBe(false);
  });
});
