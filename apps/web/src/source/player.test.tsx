import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProxyPlayer } from './player';

describe('ProxyPlayer', () => {
  it('proxy 주소를 CORS 방식(anonymous)으로 받는다', () => {
    const url = 'https://tempest-assets.example.r2.cloudflarestorage.com/proxy/clip.mp4?sig=1';
    const html = renderToStaticMarkup(<ProxyPlayer url={url} fps={{ num: 24, den: 1 }} onTime={() => {}} />);
    const video = html.match(/<video\b[^>]*>/)?.[0] ?? '';
    expect(video).toContain(`src="${url.replace(/&/g, '&amp;')}"`);
    expect(video).toContain('crossorigin="anonymous"');
  });
});
