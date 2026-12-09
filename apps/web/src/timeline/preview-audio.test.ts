import { describe, expect, it } from 'vitest';
import type { MediaDetail } from '../doc/types';
import type { Item } from './layout';
import { audioLaneCuts, urlOf } from './preview-audio';

const detail = (kind: string, views: { proxy_url?: string | null; audio_proxy_url?: string | null }) =>
  ({ kind, url: 'original', views: { proxy_url: null, audio_proxy_url: null, ...views } }) as MediaDetail;

describe('preview audio source', () => {
  it('plays the light copy of an audio file when there is one and the original otherwise', () => {
    expect(urlOf(detail('audio', { audio_proxy_url: 'copy' }))).toBe('copy');
    expect(urlOf(detail('audio', {}))).toBe('original');
  });

  it('plays a video through its video proxy', () => {
    expect(urlOf(detail('video', { proxy_url: 'proxy' }))).toBe('proxy');
  });
});

const cutItem = (id: string, media: string, track: number, start: number, end: number) =>
  ({ kind: 'cut', id, track, start, end, cut: { id, media, seq_in: start, seq_out: end, dissolve_in: 0, dissolve_out: 0, opacity: 1, motion: { scale: 1, pos: [0.5, 0.5] } } }) as unknown as Item;

describe('cuts that sound through an audio element', () => {
  const sources = new Map([['a', { url: 'proxy' }], ['b', { url: 'proxy' }], ['file', { url: null }]]);
  const ids = (items: Item[]) => audioLaneCuts(items, sources).map((cut) => cut.id);

  it('leaves a fully visible cut to its video', () => {
    expect(ids([cutItem('c1', 'a', 1, 0, 50), cutItem('c2', 'b', 1, 50, 100)])).toEqual([]);
  });

  it('gives the cut a full upper layer hides, and the cut without a video proxy, to an audio element', () => {
    expect(ids([cutItem('low', 'a', 1, 0, 50), cutItem('top', 'b', 2, 0, 50), cutItem('file', 'file', 1, 50, 80)])).toEqual(['low', 'file']);
  });

  it('keeps a cut that an upper layer hides only for a while', () => {
    expect(ids([cutItem('low', 'a', 1, 0, 100), cutItem('top', 'b', 2, 40, 60)])).toEqual(['low']);
  });
});
