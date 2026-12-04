import type { PrprojCandidate, PrprojClip, PrprojMap, PrprojParse, PrprojSequence, PrprojTrack } from '../api';

export type RowState = 'ok' | 'missing' | 'same' | 'generated';
export type MapRow = { ref: string; name: string; path: string | null; state: RowState; mediaId: string | null; candidates: PrprojCandidate[]; clips: number; needed: number };
export type TrackInfo = { name: string; kind: 'video' | 'audio'; clips: number };
export type Plan = { cuts: number; videoTracks: number; audioClips: number; audioTracks: number; seconds: number; frames: number };

export const trackName = (track: PrprojTrack) => `${track.kind === 'video' ? 'V' : 'A'}${track.index}`;
const refKey = (clip: PrprojClip) => clip.ref_id ?? clip.name;

function* used(sequence: PrprojSequence, exclude: Set<string>) {
  for (const track of sequence.tracks) {
    if (track.muted || exclude.has(trackName(track))) continue;
    for (const clip of track.clips) if (!clip.disabled) yield { track, clip };
  }
}

export function tracksOf(sequence: PrprojSequence): TrackInfo[] {
  return sequence.tracks.filter((track) => !track.muted && track.clips.length > 0).map((track) => ({
    name: trackName(track), kind: track.kind, clips: track.clips.filter((clip) => clip.ref_kind === 'file' && !clip.disabled).length,
  }));
}

export function planOf(sequence: PrprojSequence, tps: number, exclude: Set<string>): Plan {
  const video = new Set<string>(); const audio = new Set<string>();
  let cuts = 0; let audioClips = 0;
  for (const { track, clip } of used(sequence, exclude)) {
    if (clip.ref_kind !== 'file') continue;
    if (track.kind === 'video') { cuts += 1; video.add(trackName(track)); } else { audioClips += 1; audio.add(trackName(track)); }
  }
  return { cuts, videoTracks: video.size, audioClips, audioTracks: audio.size, seconds: sequence.length_ticks / tps, frames: Math.round(sequence.length_ticks / sequence.frame_ticks) };
}

const ORDER: Record<RowState, number> = { missing: 0, same: 1, ok: 2, generated: 3 };

export function mapRows(parse: PrprojParse, sequence: PrprojSequence, map: PrprojMap, exclude: Set<string>): MapRow[] {
  const clips = new Map<string, number>(); const needed = new Map<string, number>();
  for (const { clip } of used(sequence, exclude)) {
    const key = refKey(clip);
    clips.set(key, (clips.get(key) ?? 0) + 1);
    needed.set(key, Math.max(needed.get(key) ?? 0, clip.out_ticks / parse.ticks_per_second));
  }
  const paths = new Map(parse.refs.map((ref) => [ref.ref_id, ref.path]));
  const base = (ref: string, name: string) => ({ ref, name, path: paths.get(ref) ?? null, clips: clips.get(ref) ?? 0, needed: needed.get(ref) ?? 0 });
  const rows: MapRow[] = [
    ...map.matched.map((m) => ({ ...base(m.ref_id, m.name), state: 'ok' as const, mediaId: m.media_id, candidates: [] })),
    ...map.unmatched.map((u) => ({ ...base(u.ref_id, u.name), state: u.candidates.length ? 'same' as const : 'missing' as const, mediaId: null, candidates: u.candidates })),
    ...map.generated.map((g) => ({ ...base(g.ref_id, g.name), state: 'generated' as const, mediaId: null, candidates: [] })),
  ];
  return rows.filter((row) => clips.has(row.ref)).sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name));
}

export function outsideMissing(parse: PrprojParse, sequence: PrprojSequence, library: Set<string>) {
  const inside = new Set<string>();
  for (const track of sequence.tracks) for (const clip of track.clips) inside.add(refKey(clip));
  return parse.refs.filter((ref) => ref.ref_kind === 'file' && !inside.has(ref.ref_id) && !library.has(ref.name.toLowerCase())).length;
}

export function folderOf(path: string | null) {
  if (!path) return null;
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.slice(Math.max(1, parts.length - 3), -1).join('/') || null;
}
