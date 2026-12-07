import type { EditDoc } from '../doc/types';
import { byLang, type Cue } from '../shorts/local-ops';

export type TrackRow =
  | { kind: 'video'; track: number; label: string }
  | { kind: 'text'; track: string; label: string; cues: Cue[] }
  | { kind: 'audio'; track: string; label: string };

export function trackRows(doc: Pick<EditDoc, 'cuts' | 'cells' | 'audio'> & Partial<Pick<EditDoc, 'texts'>>): TrackRow[] {
  const top = Math.max(1, ...doc.cuts.map((cut) => cut.track ?? 1), ...doc.cells.map((cell) => cell.track));
  const video: TrackRow[] = Array.from({ length: top }, (_, i) => ({ kind: 'video', track: top - i, label: `V${top - i}` }));
  const texts = Object.entries((doc.texts ?? {}) as Record<string, Cue[]>).filter(([, cues]) => cues.length).sort(([a], [b]) => byLang(a, b));
  const text: TrackRow[] = texts.map(([lang, cues]) => ({ kind: 'text', track: lang, label: lang, cues }));
  const names = [...new Set([...Object.keys(doc.audio.tracks), ...doc.audio.clips.map((clip) => clip.track)])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const audio: TrackRow[] = (names.length ? names : ['music']).map((name) => ({ kind: 'audio', track: name, label: name === 'music' ? '음악' : name }));
  return [...video, ...text, ...audio];
}
