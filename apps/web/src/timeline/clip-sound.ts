import { sec } from '../doc/time';
import type { AudioClip, Rational } from '../doc/types';
import { fpsValue } from './layout';

export const sourceSecondsAt = (clip: AudioClip, frame: number, fps: Rational) => sec(clip.src_in_t) + (frame - clip.seq_in) / fpsValue(fps) * clip.atempo;

export function fadeAt(clip: AudioClip, frame: number) {
  const fadeIn = clip.fade_in ? Math.min(1, (frame - clip.seq_in) / clip.fade_in) : 1;
  const fadeOut = clip.fade_out ? Math.min(1, (clip.seq_out - frame) / clip.fade_out) : 1;
  return Math.max(0, fadeIn) * Math.max(0, fadeOut);
}
