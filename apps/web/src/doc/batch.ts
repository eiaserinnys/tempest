import { ApiError } from '../api';
import type { Notice, Op, Outcome } from './types';

const LIMIT = /source range (ends after|starts before) the source/;

export const SLIP_LIMIT: Notice = { kind: 'slip-limit', text: '원본 끝을 넘어서 옮기지 않았어요' };

export function batchId() { return `b_${crypto.randomUUID()}`; }

export function readFailure(error: unknown, ops: Op[] = []): { outcome: Exclude<Outcome, 'ok'>; notice: Notice } {
  if (!(error instanceof ApiError)) return { outcome: 'failed', notice: { kind: 'failed', text: '서버에 저장하지 못했어요' } };
  if (error.status === 409 && error.body.reload) return { outcome: 'conflict', notice: { kind: 'conflict', text: '편집 단위가 바뀌어 새로 불러왔어요' } };
  if (error.status === 409 && Array.isArray(error.body.conflict)) return { outcome: 'conflict', notice: { kind: 'conflict', text: '다른 곳에서 먼저 고쳐서 새로 불러왔어요' } };
  if (error.status === 409 && error.body.held) return { outcome: 'held', notice: { kind: 'held', text: '보류 중이라 저장하지 않았어요' } };
  if (error.status === 400 && LIMIT.test(error.message)) {
    const speeding = ops.some((op) => op.op === 'cut.set_speed');
    return { outcome: 'rejected', notice: speeding ? { kind: 'slip-limit', text: '원본이 모자라 배속을 바꾸지 않았어요' } : SLIP_LIMIT };
  }
  if (error.status === 400) return { outcome: 'rejected', notice: { kind: 'rejected', text: '그렇게 바꿀 수 없어요' } };
  return { outcome: 'failed', notice: { kind: 'failed', text: '서버에 저장하지 못했어요' } };
}
