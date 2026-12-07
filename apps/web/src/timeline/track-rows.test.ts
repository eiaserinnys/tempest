import { describe, expect, it } from 'vitest';
import type { EditDoc } from '../doc/types';
import { trackRows } from './track-rows';

const doc = (tracks: number[], audio: Record<string, { kind: string; level_db: number }>, clipTracks: string[]) =>
  ({ cuts: tracks.map((track) => ({ track })), cells: [], audio: { tracks: audio, clips: clipTracks.map((track) => ({ track })) } }) as unknown as EditDoc;

describe('trackRows', () => {
  it('lists every video track from the highest number down, then audio tracks by name', () => {
    const rows = trackRows(doc([1, 3, 1], { A2: { kind: 'sfx', level_db: 0 }, A1: { kind: 'music', level_db: 0 } }, ['A1', 'A3']));
    expect(rows.map((row) => [row.kind, row.label])).toEqual([
      ['video', 'V3'], ['video', 'V2'], ['video', 'V1'], ['audio', 'A1'], ['audio', 'A2'], ['audio', 'A3'],
    ]);
  });
  it('keeps the added empty video tracks and never hides a track in use', () => {
    const labels = (value: EditDoc) => trackRows(value).filter((row) => row.kind === 'video').map((row) => row.label);
    expect(labels({ ...doc([1], {}, []), video_tracks: 3 })).toEqual(['V3', 'V2', 'V1']);
    expect(labels({ ...doc([4], {}, []), video_tracks: 2 })).toEqual(['V4', 'V3', 'V2', 'V1']);
  });
  it('follows audio.order and sorts the tracks it does not list by name after it', () => {
    const level = { kind: 'sfx', level_db: 0 };
    const base = doc([1], { A10: level, A2: level, music: level, A1: level }, []);
    const labels = (order?: string[]) => trackRows({ ...base, audio: { ...base.audio, order } }).filter((row) => row.kind === 'audio').map((row) => row.label);
    expect(labels(['music', 'A10', 'gone'])).toEqual(['음악', 'A10', 'A1', 'A2']);
    expect(labels()).toEqual(['A1', 'A2', 'A10', '음악']);
    expect(trackRows({ ...doc([1], {}, []), video_tracks: 1 }).map((row) => row.label)).toEqual(['V1', '음악']);
  });
});
