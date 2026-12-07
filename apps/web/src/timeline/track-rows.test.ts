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
});
