import { addT, sec } from '../doc/time';
import type { AudioClip, Cut, Edit, EditDoc, Op, Rational } from '../doc/types';
import { slip, slipDelta, slipFit, updateClip } from './ops';

const SAME_SPEED = 1e-6;
const SAME_START_SECONDS = 0.1;

export function syncSounds(cut: Cut, clips: AudioClip[], fps: Rational): AudioClip[] {
  const rate = fps.num / fps.den;
  const sourceStart = (seqIn: number, srcIn: Rational, speed: number) => seqIn - (sec(srcIn) * rate) / speed;
  const own = sourceStart(cut.seq_in, cut.src_in_t, cut.speed);
  const near = SAME_START_SECONDS * rate + 1e-6;
  const overlap = (clip: AudioClip) => Math.min(clip.seq_out, cut.seq_out) - Math.max(clip.seq_in, cut.seq_in);
  return clips
    .filter((clip) => clip.media === cut.media && Math.abs(clip.atempo - cut.speed) < SAME_SPEED && overlap(clip) > 0
      && Math.abs(sourceStart(clip.seq_in, clip.src_in_t, clip.atempo) - own) <= near)
    .sort((a, b) => overlap(b) - overlap(a));
}

export function soleSounds(doc: EditDoc, gone: Cut[]): AudioClip[] {
  const ids = new Set(gone.map((cut) => cut.id));
  const synced = (cut: Cut) => syncSounds(cut, doc.audio.clips, doc.sequence.fps);
  const kept = new Set(doc.cuts.filter((cut) => !ids.has(cut.id)).flatMap(synced));
  return [...new Set(gone.flatMap(synced))].filter((clip) => !kept.has(clip) && doc.audio.tracks[clip.track]?.kind !== 'music');
}

export const setSyncLevel = (cutId: string, level: number, fps: Rational): Edit => (doc) => {
  const cut = doc.cuts.find((other) => other.id === cutId);
  const ops = cut ? syncSounds(cut, doc.audio.clips, fps).map((clip) => updateClip(clip, { level_db: level })) : [];
  return ops.length ? ops : null;
};

export function slipOps(cut: Cut, frames: number, fps: Rational, sounds: AudioClip[]): Op[] {
  const delta = slipDelta(cut, frames, fps);
  return [slip(cut, frames, fps), ...sounds.map((clip) => updateClip(clip, { src_in_t: addT(clip.src_in_t, delta) }))];
}

export const slipEdit = (cutId: string, frames: number, fps: Rational, duration: number | null): Edit => (doc) => {
  const cut = doc.cuts.find((other) => other.id === cutId);
  if (!cut) return null;
  const sounds = syncSounds(cut, doc.audio.clips, fps);
  const count = slipFit(cut, frames, fps, duration, sounds);
  return count ? slipOps(cut, count, fps, sounds) : null;
};
