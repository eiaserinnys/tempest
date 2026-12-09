import { describe, expect, it } from 'vitest';
import type { MediaDetail } from '../doc/types';
import { urlOf } from './preview-audio';

const detail = (kind: string, views: { proxy_url?: string | null; audio_proxy_url?: string | null }) =>
  ({ kind, url: 'original', views: { proxy_url: null, audio_proxy_url: null, ...views } }) as MediaDetail;

describe('preview audio source', () => {
  it('plays the light copy of an audio file when there is one and the original otherwise', () => {
    expect(urlOf(detail('audio', { audio_proxy_url: 'copy' }))).toBe('copy');
    expect(urlOf(detail('audio', {}))).toBe('original');
  });

  it('plays a video through its sound copy when there is one and through its video proxy otherwise', () => {
    expect(urlOf(detail('video', { proxy_url: 'proxy', audio_proxy_url: 'copy' }))).toBe('copy');
    expect(urlOf(detail('video', { proxy_url: 'proxy' }))).toBe('proxy');
  });
});
