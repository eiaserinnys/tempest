import { describe, expect, it } from 'vitest';
import type { Cut } from '../doc/types';
import { layersAt, markAlpha, type Item } from './layout';

const fullFrame = (id: string, track: number): Item => ({
  kind: 'cut', id, track, start: 0, end: 50,
  cut: { id, media: `m-${id}`, seq_in: 0, seq_out: 50, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 } as unknown as Cut,
});

describe('preview layers under a full-frame overlay', () => {
  const items = [fullFrame('base', 1), fullFrame('over', 2)];
  const shown = (alpha: boolean) => layersAt(markAlpha(items, new Map([['m-over', { alpha }]])), 10).map((item) => item.id);

  it('keeps the lower layer under media with alpha', () => expect(shown(true)).toEqual(['base', 'over']));
  it('drops the lower layer under opaque media', () => expect(shown(false)).toEqual(['over']));
});
