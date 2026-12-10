import { describe, expect, it } from 'vitest';
import { sourceFacts } from './format';
import type { Probe } from './doc/types';

const probe = (value: Partial<Probe>): Probe => ({ duration: 12, width: null, height: null, fps_num: null, fps_den: null, ...value });

describe('sourceFacts', () => {
  it('shows the original resolution and a trimmed frame rate for video', () => {
    expect(sourceFacts('video', probe({ width: 1920, height: 1080, fps_num: 30000, fps_den: 1001 }))).toEqual({ resolution: '1920×1080', fps: '29.97 fps' });
    expect(sourceFacts('video', probe({ width: 3840, height: 2160, fps_num: 60000, fps_den: 1001 })).fps).toBe('59.94 fps');
    expect(sourceFacts('video', probe({ width: 1920, height: 1080, fps_num: 30, fps_den: 1 })).fps).toBe('30 fps');
  });
  it('shows only the resolution for an image and nothing for audio', () => {
    expect(sourceFacts('image', probe({ width: 1920, height: 1080, fps_num: 30, fps_den: 1 }))).toEqual({ resolution: '1920×1080', fps: null });
    expect(sourceFacts('audio', probe({ width: 1280, height: 720, fps_num: 30, fps_den: 1 }))).toEqual({ resolution: null, fps: null });
  });
  it('leaves out each missing piece when the probe is missing or empty', () => {
    expect(sourceFacts('video', null)).toEqual({ resolution: null, fps: null });
    expect(sourceFacts('video', probe({ width: 1920, height: 1080 }))).toEqual({ resolution: '1920×1080', fps: null });
    expect(sourceFacts('image', probe({}))).toEqual({ resolution: null, fps: null });
  });
});
