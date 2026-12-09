import { sec } from '../doc/time';
import type { AudioClip, Cut, Rational } from '../doc/types';
import { fpsValue } from './layout';

export const sourceSecondsAt = (clip: AudioClip, frame: number, fps: Rational) => sec(clip.src_in_t) + (frame - clip.seq_in) / fpsValue(fps) * clip.atempo;

export function fadeAt(clip: AudioClip, frame: number) {
  const fadeIn = clip.fade_in ? Math.min(1, (frame - clip.seq_in) / clip.fade_in) : 1;
  const fadeOut = clip.fade_out ? Math.min(1, (clip.seq_out - frame) / clip.fade_out) : 1;
  return Math.max(0, fadeIn) * Math.max(0, fadeOut);
}

export const cutGain = (cut: Cut) => (cut.audio ? Math.pow(10, cut.audio.level_db / 20) : 0);

export const cutClip = (cut: Cut, level_db: number) => ({
  media: cut.media, seq_in: cut.seq_in, seq_out: cut.seq_out, src_in_t: cut.src_in_t, level_db, fade_in: 0, fade_out: 0, atempo: cut.speed,
});
