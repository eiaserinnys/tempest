export type VideoState = Pick<HTMLVideoElement, 'readyState' | 'seeking' | 'ended' | 'paused' | 'currentTime' | 'duration'>;
export type SeekTarget = { item: string; media: string; url: string; time: number };

export const SOUND_LAG_SECONDS = 0.5;

export const lagsBehindSound = (video: Pick<VideoState, 'currentTime'>, time: number, sounding: boolean) =>
  sounding && time - video.currentTime >= 0 && time - video.currentTime < SOUND_LAG_SECONDS;

export const within = (video: Pick<VideoState, 'duration'>, time: number) => Math.max(0, Math.min(time, Number.isFinite(video.duration) ? video.duration : time));

const atEnd = (video: VideoState, time: number, tolerance: number) => Number.isFinite(video.duration) && time >= video.duration - tolerance * 2;

export const arrived = (video: VideoState, time: number, tolerance: number, reach = tolerance) =>
  Math.abs(video.currentTime - within(video, time)) <= reach || (atEnd(video, time, tolerance) && atEnd(video, video.currentTime, tolerance));

export function loadStep(old: SeekTarget | null, want: SeekTarget, video: VideoState, tolerance: number, reach: number): 'keep' | 'new' | 'again' {
  if (!old || old.item !== want.item || old.media !== want.media || Math.abs(old.time - want.time) > tolerance) return 'new';
  if (old.url === want.url && (video.readyState === 0 || video.seeking)) return 'keep';
  return arrived(video, want.time, tolerance, reach) ? 'keep' : 'again';
}

export const videoReady = (video: VideoState, playing: boolean, tolerance: number) =>
  !video.seeking && (video.ended || video.readyState >= (playing && !atEnd(video, video.currentTime, tolerance) ? 3 : 2));

export const needsBuffering = (video: VideoState, playing: boolean, shown: boolean) =>
  !video.ended && video.readyState < (playing ? 3 : 2) && (playing || !shown);
