import { audioTrackNames, videoTrackCount } from '../../../../packages/edit-doc/src/tracks';
import type { EditDoc } from '../doc/types';
import { byLang, type Cue } from '../shorts/local-ops';

export type TrackRow =
  | { kind: 'video'; track: number; label: string }
  | { kind: 'text'; track: string; label: string; cues: Cue[] }
  | { kind: 'audio'; track: string; label: string };

export const videoLabel = (track: number) => `V${track}`;
export const audioLabel = (track: string) => (track === 'music' ? '음악' : track);

export function trackRows(doc: Pick<EditDoc, 'cuts' | 'cells' | 'audio'> & Partial<Pick<EditDoc, 'texts' | 'video_tracks'>>): TrackRow[] {
  const top = videoTrackCount(doc);
  const video: TrackRow[] = Array.from({ length: top }, (_, i) => ({ kind: 'video', track: top - i, label: videoLabel(top - i) }));
  const texts = Object.entries((doc.texts ?? {}) as Record<string, Cue[]>).filter(([, cues]) => cues.length).sort(([a], [b]) => byLang(a, b));
  const text: TrackRow[] = texts.map(([lang, cues]) => ({ kind: 'text', track: lang, label: lang, cues }));
  const audio: TrackRow[] = audioTrackNames(doc).map((name) => ({ kind: 'audio', track: name, label: audioLabel(name) }));
  return [...video, ...text, ...audio];
}
