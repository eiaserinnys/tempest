import { describe, expect, it } from 'vitest';
import { editDoc, type EditDoc, type Op } from '@tempest/contracts';
import { applyInverse, applyOps, type OpContext } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const clip = { id: 'a1', rev: 1, track: 'music', media: 'm_music', seq_in: 60, seq_out: 360, src_in_t: t(1), level_db: null, fade_in: 0, fade_out: 0, atempo: 1 };
const base: EditDoc = editDoc.parse({
  schema: 'edit/3',
  sequence: { w: 1920, h: 1080, fps: t(60), out_fps: t(60), length: 1200 },
  markers: { beat_grid: null, list: [] },
  cuts: [], slates: [], text_slots: {}, texts: {},
  audio: { tracks: { music: { kind: 'music', level_db: 0 } }, clips: [clip, { ...clip, id: 'a2', seq_in: 400, seq_out: 520, src_in_t: t(0) }], mutes: [], target: { lufs: -14, tp: -1.5 } },
  outputs: [],
});
const ctx: OpContext = { media: (id) => (id === 'm_missing' ? undefined : { duration: id === 'm_short' ? 2 : 10 }), scene: () => undefined, music: () => undefined };
const run = (doc: EditDoc, op: Op) => applyOps(doc, [op], ctx);
const update = (args: Record<string, unknown>, doc = base) => run(doc, { op: 'audio.update_clip', target_id: 'a1', expected_rev: 1, args });
const find = (doc: EditDoc, id: string) => doc.audio.clips.find((c) => c.id === id);

describe('audio-ops', () => {
  it('audio-ops: audio.update_clip changes only the given fields and the inverse restores the clip', () => {
    const changed = update({ seq_in: 90, seq_out: 330, src_in_t: t(3, 2), fade_in: 30, fade_out: 12, level_db: -6 });
    expect(find(changed.doc, 'a1')).toEqual({ ...clip, rev: 2, seq_in: 90, seq_out: 330, src_in_t: t(3, 2), fade_in: 30, fade_out: 12, level_db: -6 });
    expect(find(changed.doc, 'a2')).toEqual(find(base, 'a2'));
    expect(applyInverse(changed.doc, changed.inverse)).toEqual(base);
    const cleared = update({ level_db: null }, { ...base, audio: { ...base.audio, clips: [{ ...clip, level_db: -3 }] } });
    expect(find(cleared.doc, 'a1')!.level_db).toBeNull();
  });
  it('audio-ops: audio.update_clip swaps the media and the track, and the inverse restores both', () => {
    const changed = update({ media: 'm_other', track: 'sfx', src_in_t: t(0), seq_out: 660 });
    expect(find(changed.doc, 'a1')).toMatchObject({ media: 'm_other', track: 'sfx', seq_out: 660 });
    expect(changed.doc.audio.tracks.sfx).toEqual({ kind: 'music', level_db: 0 });
    expect(applyInverse(changed.doc, changed.inverse)).toEqual(base);
  });
  it('audio-ops: audio.update_clip refuses an empty span, a range outside the source and an unknown media', () => {
    expect(() => update({ seq_out: 60 })).toThrow('seq_out must follow seq_in');
    expect(() => update({ seq_in: -1 })).toThrow('seq_out must follow seq_in');
    expect(() => update({ src_in_t: t(-1, 60) })).toThrow('source range starts before the source');
    expect(find(update({ seq_out: 600 }).doc, 'a1')!.seq_out).toBe(600);
    expect(() => update({ seq_out: 602 })).toThrow('source range ends after the source');
    expect(() => update({ media: 'm_short' })).toThrow('source range ends after the source');
    expect(() => update({ media: 'm_missing' })).toThrow('media not found');
  });
  it('audio-ops: a clip already past its source can still move and change level', () => {
    const long: EditDoc = { ...base, audio: { ...base.audio, clips: [{ ...clip, seq_out: 900 }] } };
    expect(find(update({ seq_in: 120, seq_out: 960 }, long).doc, 'a1')).toMatchObject({ seq_in: 120, seq_out: 960 });
    expect(find(update({ level_db: -9 }, long).doc, 'a1')!.level_db).toBe(-9);
  });
  it('audio-ops: add_clip and update_clip keep target_lufs, null clears it and a value outside -70..0 is refused', () => {
    const added = run(base, { op: 'audio.add_clip', args: { id: 'a3', track: 'music', media: 'm_music', seq_in: 600, seq_out: 660, target_lufs: -16 } });
    expect(find(added.doc, 'a3')!.target_lufs).toBe(-16);
    const changed = update({ target_lufs: -33 });
    expect(find(changed.doc, 'a1')!.target_lufs).toBe(-33);
    expect(applyInverse(changed.doc, changed.inverse)).toEqual(base);
    expect(find(update({ target_lufs: null }, { ...base, audio: { ...base.audio, clips: [{ ...clip, target_lufs: -16 }] } }).doc, 'a1')!.target_lufs ?? null).toBeNull();
    for (const target_lufs of [5, -80]) {
      expect(() => update({ target_lufs })).toThrow('target_lufs');
      expect(() => run(base, { op: 'audio.add_clip', args: { id: 'a3', track: 'music', media: 'm_music', seq_in: 600, seq_out: 660, target_lufs } })).toThrow('target_lufs');
    }
  });
  it('audio-ops: audio.remove_clip removes one clip and the inverse puts it back', () => {
    const removed = run(base, { op: 'audio.remove_clip', target_id: 'a1', expected_rev: 1, args: {} });
    expect(removed.doc.audio.clips.map((c) => c.id)).toEqual(['a2']);
    expect(applyInverse(removed.doc, removed.inverse)).toEqual(base);
    expect(() => run(base, { op: 'audio.remove_clip', target_id: 'a9', args: {} })).toThrow('audio clip not found');
  });
});
