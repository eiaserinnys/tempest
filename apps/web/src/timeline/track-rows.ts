import type { EditDoc } from '../doc/types';

export type TrackRow = { kind: 'video'; track: number; label: string } | { kind: 'audio'; track: string; label: string };

export function trackRows(doc: Pick<EditDoc, 'cuts' | 'cells' | 'audio'>): TrackRow[] {
  const top = Math.max(1, ...doc.cuts.map((cut) => cut.track ?? 1), ...doc.cells.map((cell) => cell.track));
  const video: TrackRow[] = Array.from({ length: top }, (_, i) => ({ kind: 'video', track: top - i, label: `V${top - i}` }));
  const names = [...new Set([...Object.keys(doc.audio.tracks), ...doc.audio.clips.map((clip) => clip.track)])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const audio: TrackRow[] = (names.length ? names : ['music']).map((name) => ({ kind: 'audio', track: name, label: name === 'music' ? '음악' : name }));
  return [...video, ...audio];
}
