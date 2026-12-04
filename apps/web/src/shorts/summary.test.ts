import { describe, expect, it } from 'vitest';
import { draftSentence } from './summary';

describe('에이전트 묶음 요약', () => {
  it('컷, 언어별 자막 줄, 음악, 내레이션 개수로 넣은 것을 한 문장으로 말한다', () => {
    expect(draftSentence('agent:서소영', 14, { cuts: 9, texts: [['KO', 12], ['EN', 0]], music: 1, narration: true }))
      .toBe('서소영 님이 판 14에서 컷 9개, 자막 KO 12줄, 음악 1곡, 내레이션을 넣었어요');
    expect(draftSentence('agent:blossom', 3, { cuts: 2, texts: [], music: 0, narration: false }))
      .toBe('blossom 님이 판 3에서 컷 2개를 넣었어요');
  });
});
