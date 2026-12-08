import type { Selection } from '@tempest/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { selectionReporter } from './selection-report';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const at = (frame: number, id = 'c1'): Selection => ({ view: 'timeline', frame, item: { kind: 'cut', id }, cue: null });
function reporter() {
  const send = vi.fn((_selection: Selection) => Promise.resolve());
  const { report } = selectionReporter(send, { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as number) });
  return { send, report };
}

it('0.4초 안의 변화는 마지막 값 한 번만 보내고 같은 값은 다시 보내지 않는다', async () => {
  const { send, report } = reporter();
  report(at(1), false);
  await vi.advanceTimersByTimeAsync(300);
  report(at(2), false);
  await vi.advanceTimersByTimeAsync(300);
  report(at(3, 'c2'), false);
  await vi.advanceTimersByTimeAsync(400);
  expect(send.mock.calls).toEqual([[at(3, 'c2')]]);
  report(at(3, 'c2'), false);
  await vi.advanceTimersByTimeAsync(400);
  expect(send).toHaveBeenCalledTimes(1);
});

it('재생 중 프레임 변화는 보내지 않고 멈추면 멈춘 프레임을 한 번 보낸다', async () => {
  const { send, report } = reporter();
  report(at(0), false);
  await vi.advanceTimersByTimeAsync(400);
  send.mockClear();
  for (let frame = 1; frame <= 90; frame += 1) {
    report(at(frame), true);
    await vi.advanceTimersByTimeAsync(16);
  }
  expect(send).not.toHaveBeenCalled();
  report(at(90), false);
  await vi.advanceTimersByTimeAsync(400);
  expect(send.mock.calls).toEqual([[at(90)]]);
});
