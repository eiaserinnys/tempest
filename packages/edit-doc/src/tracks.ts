type VideoStack = { video_tracks?: number; cuts: { track?: number }[]; cells: { track: number }[] };
type AudioStack = { audio: { tracks: Record<string, unknown>; clips: { track: string }[]; order?: string[] } };

export const videoTrackCount = (doc: VideoStack) => Math.max(1, doc.video_tracks ?? 1, ...doc.cuts.map((cut) => cut.track ?? 1), ...doc.cells.map((cell) => cell.track));

export function freeAudioTrackName(names: string[]) {
  let number = 1;
  while (names.includes(`A${number}`)) number += 1;
  return `A${number}`;
}

export function audioTrackNames({ audio }: AudioStack) {
  const present = new Set([...Object.keys(audio.tracks), ...audio.clips.map((clip) => clip.track)]);
  if (!present.size) return ['music'];
  const listed = (audio.order ?? []).filter((name) => present.delete(name));
  return [...listed, ...[...present].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))];
}
