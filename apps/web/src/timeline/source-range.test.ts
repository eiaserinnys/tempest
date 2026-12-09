import { describe, expect, it } from 'vitest';
import { applyOps } from '../../../../packages/edit-doc/src/apply';
import type { Cut, EditDoc } from '../doc/types';
import { sourceRangeText } from './source-range';
import { slipEdit } from './element-kinds';

const t = (num: number, den = 1) => ({ num, den });
const fps = t(60);
const name = 'S0102_Combo_A3DG_H_v2.mp4';
const ctx = { media: () => ({ duration: 120 }), scene: () => undefined, music: () => undefined };
const picture = (speed: number) => ({ id: 'c1', rev: 3, media: 'm1', seq_in: 794, seq_out: 942, src_in_t: t(71913, 1000), src_out_t: t(74371, 1000), speed }) as Cut;

function slipped(cut: Cut, frames: number) {
  const doc = { cuts: [cut], cells: [], slates: [], text_slots: {}, texts: {}, audio: { tracks: {}, clips: [], mutes: [] }, outputs: [] } as unknown as EditDoc;
  const edit = slipEdit(cut.id, frames, fps, 120);
  const ops = typeof edit === 'function' ? edit(doc, { amount: 0, presses: 1 })! : edit;
  return (applyOps(doc as never, ops as never, ctx).doc as unknown as EditDoc).cuts[0]!;
}

describe('원본 구간 복사 글', () => {
  it('파일 이름과 원본 초, 화면과 같은 시각을 한 줄로 적는다', () => {
    expect(sourceRangeText(name, picture(1))).toBe('S0102_Combo_A3DG_H_v2.mp4 71.913초 ~ 74.371초 (1:11.91 → 1:14.37)');
  });

  it('슬립으로 민 칸 수와 배속만큼 시작과 끝이 뒤로 간다', () => {
    expect(sourceRangeText(name, slipped(picture(1), 30))).toBe('S0102_Combo_A3DG_H_v2.mp4 72.413초 ~ 74.871초 (1:12.41 → 1:14.87)');
    expect(sourceRangeText(name, slipped(picture(2), 30))).toBe('S0102_Combo_A3DG_H_v2.mp4 72.913초 ~ 75.371초 (1:12.91 → 1:15.37)');
  });
});
