import { describe, expect, it } from 'vitest';
import type { EditDoc } from '../doc/types';
import { isTitle, type Cue } from './local-ops';

const doc = {
  sequence: { w: 1080, h: 1920 },
  text_slots: { upper: { anchor: 'center', alignment: 8 }, lower: { anchor: 'center', alignment: 2 }, corner: { anchor: 'center', alignment: 1 } },
} as unknown as EditDoc;
const cue = (slot: string, alignment?: number): Cue => ({ id: slot, rev: 0, seq_in: 0, seq_out: 1, text: '글', slot, pos: null, size: null, color: null, alignment });

describe('isTitle', () => {
  it('슬롯 정렬이 위쪽이면 제목이고 아래쪽이면 아니다', () => {
    expect(isTitle(doc, cue('upper'))).toBe(true);
    expect(isTitle(doc, cue('lower'))).toBe(false);
    expect(isTitle(doc, cue('corner'))).toBe(false);
  });

  it('자막의 정렬이 슬롯 정렬보다 우선한다', () => {
    expect(isTitle(doc, cue('upper', 2))).toBe(false);
    expect(isTitle(doc, cue('lower', 7))).toBe(true);
  });
});
