import { sec } from '../doc/time';
import type { AudioClip, Cut, Edit, Rational } from '../doc/types';
import { updateClip } from './ops';

const SAME_SPEED = 1e-6;
const HALF_FRAME = 0.5 + 1e-6;

export function syncSounds(cut: Cut, clips: AudioClip[], fps: Rational): AudioClip[] {
  const rate = fps.num / fps.den;
  const sourceStart = (seqIn: number, srcIn: Rational, speed: number) => seqIn - (sec(srcIn) * rate) / speed;
  const own = sourceStart(cut.seq_in, cut.src_in_t, cut.speed);
  const overlap = (clip: AudioClip) => Math.min(clip.seq_out, cut.seq_out) - Math.max(clip.seq_in, cut.seq_in);
  return clips
    .filter((clip) => clip.media === cut.media && Math.abs(clip.atempo - cut.speed) < SAME_SPEED && overlap(clip) > 0
      && Math.abs(sourceStart(clip.seq_in, clip.src_in_t, clip.atempo) - own) <= HALF_FRAME)
    .sort((a, b) => overlap(b) - overlap(a));
}

export const setSyncLevel = (cutId: string, level: number, fps: Rational): Edit => (doc) => {
  const cut = doc.cuts.find((other) => other.id === cutId);
  const ops = cut ? syncSounds(cut, doc.audio.clips, fps).map((clip) => updateClip(clip, { level_db: level })) : [];
  return ops.length ? ops : null;
};
