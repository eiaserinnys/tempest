import { describe, expect, it } from 'vitest';
import { PendingEdits } from '../doc/pending';
import { addT, frameT, sec } from '../doc/time';
import type { Cut, EditDoc, Op, Rational } from '../doc/types';
import { slipPress } from './keys';

const fps = { num: 60000, den: 1001 };

function cutAt(head: number, speed = 1): Cut {
  const src = frameT(head, fps, speed);
  return { id: 'c1', rev: 1, media: 'm1', scene: null, src_in_t: src, src_out_t: addT(src, frameT(120, fps, speed)), seq_in: 0, seq_out: 120, speed, track: 1, origin: 'file', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 };
}

async function slipped(cut: Cut, presses: number[], duration: number | null) {
  const sent: Op[][] = [];
  let limits = 0;
  const edits = new PendingEdits<EditDoc>({
    confirmed: () => ({ version: 1, doc: { cuts: [cut] } as EditDoc }),
    reduce: (doc) => doc,
    send: async (_batch, ops) => { sent.push(ops); return { version: 2 }; },
    reload: async () => {},
    failed: () => 'failed',
    changed: () => {},
  });
  const queued = presses.map((frames) => edits.apply(...slipPress(cut.id, frames, fps, duration, () => { limits += 1; })));
  await Promise.all(queued);
  return { requests: new Set(queued).size, delta: sent[0] ? (sent[0][0].args as { delta_t: Rational }).delta_t : null, limits };
}

const back = (frames: number, speed = 1) => { const size = frameT(frames, fps, speed); return { num: -size.num, den: size.den }; };

describe('합친 슬립과 원본 끝', () => {
  it('앞쪽 여유를 넘으면 남은 여유만큼만 보내고 한 번 알린다', async () => {
    expect(await slipped(cutAt(3), [-1, -1, -1, -1, -1], 60)).toEqual({ requests: 1, delta: back(3), limits: 1 });
    expect(await slipped(cutAt(3, 1.5), [-1, -1, -1, -1], 60)).toEqual({ requests: 1, delta: back(3, 1.5), limits: 1 });
  });

  it('뒤쪽 여유를 넘으면 원본 길이 안의 최대 프레임까지만 보낸다', async () => {
    const cut = cutAt(3);
    const aligned = sec(addT(cut.src_out_t, frameT(2, fps)));
    expect(await slipped(cut, [1, 1, 1, 1, 1], aligned)).toEqual({ requests: 1, delta: frameT(2, fps), limits: 1 });
    expect(await slipped(cut, [1, 1, 1, 1, 1], aligned + 0.005)).toEqual({ requests: 1, delta: frameT(2, fps), limits: 1 });
    expect(await slipped(cut, [1, 1, 1, 1, 1], aligned - 0.005)).toEqual({ requests: 1, delta: frameT(1, fps), limits: 1 });
    expect(await slipped(cut, [1, 1, 1, 1, 1], null)).toEqual({ requests: 1, delta: frameT(5, fps), limits: 0 });
  });

  it('여유가 없으면 요청 내용 없이 알리기만 한다', async () => {
    expect(await slipped(cutAt(0), [-1, -1, -1], 60)).toEqual({ requests: 1, delta: null, limits: 1 });
  });

  it('한 번 누른 슬립은 자르지 않고 그대로 보내 서버가 거절하게 둔다', async () => {
    expect(await slipped(cutAt(1), [-10], 60)).toEqual({ requests: 1, delta: back(10), limits: 0 });
  });
});
