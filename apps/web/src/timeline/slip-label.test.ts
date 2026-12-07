import { describe, expect, it } from 'vitest';
import { slipLabel } from './inspector';

const t = (num: number, den = 1) => ({ num, den });
const fps = t(25);

describe('슬립 칸 숫자', () => {
  it('씬에서 온 컷은 씬 시작에서 옮긴 프레임이다', () => {
    const scene = { in_t: t(2) };
    expect(slipLabel(t(2), scene, fps)).toBe('0f');
    expect(slipLabel(t(12, 5), scene, fps)).toBe('+10f');
    expect(slipLabel(t(9, 5), scene, fps)).toBe('-5f');
  });

  it('씬이 없는 컷은 원본 시작 프레임이다', () => {
    expect(slipLabel(t(84, 25), undefined, fps)).toBe('84f');
    expect(slipLabel(t(0), undefined, fps)).toBe('0f');
  });
});
