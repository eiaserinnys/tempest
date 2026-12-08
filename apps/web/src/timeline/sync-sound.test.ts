import { describe, expect, it } from 'vitest';
import type { AudioClip, Cut } from '../doc/types';
import { syncSounds } from './sync-sound';

const fps = { num: 60, den: 1 };
const cut = { id: 'c', rev: 1, media: 'm', seq_in: 600, seq_out: 720, src_in_t: { num: 5, den: 1 }, speed: 1 } as Cut;
const clip = (id: string, patch: Partial<AudioClip> = {}) => ({ id, rev: 1, track: 'A1', media: 'm', seq_in: 600, seq_out: 720, src_in_t: { num: 5, den: 1 }, atempo: 1, level_db: null, fade_in: 0, fade_out: 0, ...patch }) as AudioClip;
const found = (clips: AudioClip[], from: Cut = cut) => syncSounds(from, clips, fps).map((c) => c.id);

describe('syncSounds', () => {
  it('takes a clip with the same span', () => {
    expect(found([clip('same')])).toEqual(['same']);
  });

  it('takes J and L cuts whose sound runs past the picture with the same source mapping', () => {
    expect(found([clip('j', { seq_in: 570, src_in_t: { num: 9, den: 2 } })])).toEqual(['j']);
    expect(found([clip('l', { seq_out: 780 })])).toEqual(['l']);
  });

  it('keeps a sound four frames off its source and drops one more than a tenth of a second off', () => {
    const film = { num: 60000, den: 1001 };
    const off = (frames: number) => syncSounds(cut, [clip('off', { src_in_t: { num: 300000 + frames * 1001, den: 60000 } })], film).length;
    expect([off(4), off(-4), off(7), off(-7)]).toEqual([1, 1, 0, 0]);
  });

  it('drops another speed, another media and a span that does not overlap', () => {
    expect(found([clip('fast', { atempo: 2 })])).toEqual([]);
    expect(found([clip('other', { media: 'n' })])).toEqual([]);
    expect(found([clip('after', { seq_in: 720, seq_out: 780, src_in_t: { num: 7, den: 1 } })])).toEqual([]);
  });

  it('maps source time through the shared speed', () => {
    const fast = { ...cut, speed: 2 } as Cut;
    expect(found([clip('fast', { atempo: 2, seq_in: 570, src_in_t: { num: 4, den: 1 } })], fast)).toEqual(['fast']);
  });

  it('puts the clip that covers most of the picture first', () => {
    expect(found([clip('tail', { seq_in: 700, seq_out: 780, src_in_t: { num: 20, den: 3 } }), clip('whole')])).toEqual(['whole', 'tail']);
  });
});
