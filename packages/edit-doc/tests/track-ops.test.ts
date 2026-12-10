import { describe, expect, it } from 'vitest';
import { editDoc, type EditDoc, type Op } from '@tempest/contracts';
import { applyInverse, applyOps, audioTrackNames, commit, OpError, type OpContext, videoTrackCount } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const cut = (id: string, track: number, seqIn: number, seqOut: number, cellId: string | null = null) => ({
  id, rev: 1, media: 'm_video', scene: null, src_in_t: t(0), src_out_t: t(1), seq_in: seqIn, seq_out: seqOut, speed: 1, track,
  origin: 'new', slot: null, cell_id: cellId, motion: { scale: 1, pos: [0, 0] }, opacity: 1, dissolve_in: 0, dissolve_out: 0,
});
const cell = (id: string, track: number, seqIn: number, seqOut: number) => ({ id, rev: 1, track, seq_in: seqIn, seq_out: seqOut, origin: 'manual' });
const clip = (id: string, track: string) => ({ id, rev: 1, track, media: 'm_music', seq_in: 0, seq_out: 60, src_in_t: t(0), level_db: null, fade_in: 0, fade_out: 0 });
const level = { kind: 'sfx', level_db: 0 };

type Parts = { cuts?: unknown[]; cells?: unknown[]; slates?: unknown[]; grid?: boolean; tracks?: Record<string, unknown>; clips?: unknown[]; mutes?: unknown[]; extra?: Record<string, unknown>; order?: string[] };
const make = ({ cuts = [], cells = [], slates = [], grid = false, tracks = {}, clips = [], mutes = [], extra = {}, order }: Parts = {}): EditDoc => editDoc.parse({
  schema: 'edit/3',
  sequence: { w: 1920, h: 1080, fps: t(60), out_fps: t(60), length: 1200 },
  markers: { beat_grid: grid ? { bpm: 120, offset_frame: 0, bars: 4, source: null } : null, list: [] },
  cuts, cells, slates, text_slots: {}, texts: {},
  audio: { tracks, clips, mutes, target: { lufs: -14, tp: -1.5 }, ...(order ? { order } : {}) },
  outputs: [],
  ...extra,
});
const ctx: OpContext = { media: () => ({ duration: 10 }), scene: () => undefined, music: () => undefined };
const run = (doc: EditDoc, op: Op) => applyOps(doc, [op], ctx);
const addVideo = (doc: EditDoc) => run(doc, { op: 'track.add_video', args: {} });
const moveVideo = (doc: EditDoc, track: number, direction: 'up' | 'down') => run(doc, { op: 'track.move_video', args: { track, direction } });
const addAudio = (doc: EditDoc, args: Record<string, unknown> = {}) => run(doc, { op: 'audio.add_track', args });
const moveAudio = (doc: EditDoc, track: string, direction: 'up' | 'down') => run(doc, { op: 'audio.move_track', args: { track, direction } });
const removeVideo = (doc: EditDoc, track: number) => run(doc, { op: 'track.remove_video', args: { track } });
const removeAudio = (doc: EditDoc, name: string) => run(doc, { op: 'audio.remove_track', args: { name } });
const tracksOf = (doc: EditDoc) => [...doc.cuts, ...doc.cells].map((item) => [item.id, item.track]);
const stored = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const unrev = (doc: EditDoc) => JSON.parse(JSON.stringify(doc, (key, value) => (key === 'rev' ? 0 : value)));
const roundTrip = (before: EditDoc, changed: ReturnType<typeof run>) => {
  const undone = applyInverse(changed.doc, stored(changed.inverse));
  expect(unrev(undone)).toEqual(unrev(before));
  const redone = applyInverse(undone, stored(commit(changed.doc, structuredClone(undone)).inverse));
  expect(unrev(redone)).toEqual(unrev(changed.doc));
};

describe('track-ops', () => {
  it('track-ops: a stored document without the track fields parses as it was', () => {
    const doc = make();
    expect(doc.video_tracks).toBeUndefined();
    expect(doc.audio.order).toBeUndefined();
    expect('video_tracks' in doc).toBe(false);
    expect('order' in doc.audio).toBe(false);
    const added = addVideo(doc);
    expect(editDoc.parse(JSON.parse(JSON.stringify(added.doc))).video_tracks).toBe(2);
    expect(editDoc.parse(JSON.parse(JSON.stringify(addAudio(doc).doc))).audio.order).toEqual(['music', 'A1']);
  });
  it('track-ops: track.add_video stacks one track over the highest track in use, and undo removes the field', () => {
    const doc = make({ cuts: [cut('c1', 1, 0, 60)], cells: [cell('k1', 3, 0, 60)] });
    const added = addVideo(doc);
    expect(added.doc.video_tracks).toBe(4);
    expect(addVideo(added.doc).doc.video_tracks).toBe(5);
    expect(added.touched).toEqual(['video_tracks']);
    roundTrip(doc, added);
    expect('video_tracks' in applyInverse(added.doc, added.inverse)).toBe(false);
  });
  it('track-ops: track.move_video swaps the cuts and cells of two neighbours and keeps empty tracks', () => {
    const doc = make({ cuts: [cut('c1', 1, 0, 60, 'k1'), cut('c2', 2, 0, 60)], cells: [cell('k1', 1, 0, 60), cell('k2', 2, 60, 120)] });
    const up = moveVideo(doc, 1, 'up');
    expect(tracksOf(up.doc)).toEqual([['c1', 2], ['c2', 1], ['k1', 2], ['k2', 1]]);
    expect(up.doc.cuts[0].cell_id).toBe('k1');
    expect(up.doc.video_tracks).toBe(2);
    roundTrip(doc, up);
    expect(tracksOf(moveVideo(up.doc, 2, 'down').doc)).toEqual(tracksOf(doc));
    const tall = addVideo(addVideo(make({ cuts: [cut('c1', 1, 0, 60)] })).doc).doc;
    const lifted = moveVideo(tall, 1, 'up');
    expect([lifted.doc.cuts[0].track, lifted.doc.video_tracks]).toEqual([2, 3]);
    const lowered = moveVideo(lifted.doc, 2, 'down');
    expect([lowered.doc.cuts[0].track, lowered.doc.video_tracks]).toEqual([1, 3]);
  });
  it('track-ops: track.move_video refuses a track outside the stack', () => {
    const doc = make({ cuts: [cut('c1', 2, 0, 60)] });
    expect(() => moveVideo(doc, 2, 'up')).toThrow(OpError);
    expect(() => moveVideo(doc, 1, 'down')).toThrow(OpError);
    expect(() => moveVideo(doc, 3, 'down')).toThrow(OpError);
  });
  it('track-ops: track.move_video refuses to bring a cut or a cell onto a slate on V1', () => {
    const slate = { id: 'sl1', rev: 1, bg: 'black', slot: { from_marker: 0, to_marker: 4 }, text: {}, preset: 'slate' };
    const withCut = make({ grid: true, slates: [slate], cuts: [cut('c2', 2, 60, 180)] });
    expect(() => moveVideo(withCut, 1, 'up')).toThrow('slate');
    expect(() => moveVideo(withCut, 2, 'down')).toThrow('slate');
    const withCell = make({ grid: true, slates: [slate], cells: [cell('k2', 2, 0, 30)] });
    expect(() => moveVideo(withCell, 2, 'down')).toThrow('slate');
    const clear = make({ grid: true, slates: [slate], cuts: [cut('c2', 2, 120, 180), cut('c3', 3, 0, 60)] });
    expect(moveVideo(clear, 2, 'down').doc.cuts[0].track).toBe(1);
    expect(moveVideo(clear, 2, 'up').doc.cuts.map((item) => item.track)).toEqual([3, 2]);
  });
  it('track-ops: audio.add_track keeps the implicit music row and names the new track A1', () => {
    const doc = make();
    const added = addAudio(doc);
    expect(Object.keys(added.doc.audio.tracks)).toEqual(['music', 'A1']);
    expect(added.doc.audio.tracks.music).toEqual({ kind: 'music', level_db: 0 });
    expect(added.doc.audio.tracks.A1).toEqual(level);
    expect(added.doc.audio.order).toEqual(['music', 'A1']);
    roundTrip(doc, added);
  });
  it('track-ops: audio.add_track takes the smallest free name and appends to the shown order', () => {
    const doc = make({ tracks: { A2: level, music: level }, clips: [clip('a1', 'A1')] });
    const added = addAudio(doc, { kind: 'voice' });
    expect(added.doc.audio.tracks.A3).toEqual({ kind: 'voice', level_db: 0 });
    expect(added.doc.audio.order).toEqual(['A1', 'A2', 'music', 'A3']);
    roundTrip(doc, added);
    expect(addAudio(doc, { track: 'foley' }).doc.audio.order).toEqual(['A1', 'A2', 'music', 'foley']);
    expect(() => addAudio(doc, { track: 'music' })).toThrow('already');
    expect(() => addAudio(doc, { track: 'A1' })).toThrow('already');
  });
  it('track-ops: audio.move_track swaps neighbours in the shown order, and undo restores the old order', () => {
    const doc = make({ tracks: { A1: level, music: level }, clips: [clip('a1', 'A2')] });
    const up = moveAudio(doc, 'music', 'up');
    expect(up.doc.audio.order).toEqual(['A1', 'music', 'A2']);
    expect(up.doc.audio.clips).toEqual(doc.audio.clips);
    expect(up.doc.audio.tracks).toEqual(doc.audio.tracks);
    roundTrip(doc, up);
    expect('order' in applyInverse(up.doc, up.inverse).audio).toBe(false);
    const down = moveAudio(up.doc, 'A1', 'down');
    expect(down.doc.audio.order).toEqual(['music', 'A1', 'A2']);
    const ordered = make({ tracks: { A1: level, music: level }, order: ['music', 'gone'] });
    expect(moveAudio(ordered, 'A1', 'up').doc.audio.order).toEqual(['A1', 'music']);
  });
  it('track-ops: audio.move_track refuses a missing track and the two ends', () => {
    const doc = make({ tracks: { A1: level, A2: level } });
    expect(() => moveAudio(doc, 'A1', 'up')).toThrow(OpError);
    expect(() => moveAudio(doc, 'A2', 'down')).toThrow(OpError);
    expect(() => moveAudio(doc, 'A9', 'up')).toThrow('audio track not found');
    expect(() => moveAudio(make(), 'music', 'down')).toThrow(OpError);
  });
  it('track-ops: track.remove_video drops a middle track and pulls the tracks above it down', () => {
    const doc = make({ cuts: [cut('c1', 1, 0, 60), cut('c2', 2, 0, 60), cut('c3', 3, 60, 120)], cells: [cell('k2', 2, 60, 120), cell('k3', 3, 0, 60)] });
    const removed = removeVideo(doc, 2);
    expect(tracksOf(removed.doc)).toEqual([['c1', 1], ['c3', 2], ['k3', 2]]);
    expect(removed.doc.video_tracks).toBe(2);
    expect(videoTrackCount(removed.doc)).toBe(2);
    roundTrip(doc, removed);
  });
  it('track-ops: track.remove_video 1 clears the slates and V1, then pulls V2 down', () => {
    const slate = { id: 'sl1', rev: 1, bg: 'black', slot: { from_marker: 0, to_marker: 4 }, text: {}, preset: 'slate' };
    const doc = make({ slates: [slate], cuts: [cut('c1', 1, 0, 60), cut('c2', 2, 60, 120)], cells: [cell('k1', 1, 0, 60)] });
    const removed = removeVideo(doc, 1);
    expect(removed.doc.cuts.map((item) => [item.id, item.track])).toEqual([['c2', 1]]);
    expect(removed.doc.cells).toEqual([]);
    expect(removed.doc.slates).toEqual([]);
    expect(videoTrackCount(removed.doc)).toBe(1);
    roundTrip(doc, removed);
  });
  it('track-ops: track.remove_video refuses the last video track', () => {
    expect(() => removeVideo(make({ cuts: [cut('c1', 1, 0, 60)] }), 1)).toThrow(OpError);
    expect(() => removeVideo(make(), 1)).toThrow(OpError);
  });
  it('track-ops: audio.remove_track drops the clips, mutes, track and order entry', () => {
    const doc = make({ tracks: { music: level, A1: { kind: 'voice', level_db: 0 } }, clips: [clip('a1', 'A1'), clip('a2', 'music')], mutes: [{ track: 'A1', from: 0, to: 10 }], order: ['music', 'A1'] });
    const removed = removeAudio(doc, 'A1');
    expect(removed.doc.audio.clips.map((item) => item.id)).toEqual(['a2']);
    expect(removed.doc.audio.mutes).toEqual([]);
    expect(Object.keys(removed.doc.audio.tracks)).toEqual(['music']);
    expect(removed.doc.audio.order).toEqual(['music']);
    expect(audioTrackNames(removed.doc)).toEqual(['music']);
    roundTrip(doc, removed);
  });
  it('track-ops: audio.remove_track refuses the last audio row', () => {
    expect(() => removeAudio(make(), 'music')).toThrow(OpError);
    expect(() => removeAudio(make({ tracks: { music: level } }), 'music')).toThrow(OpError);
    expect(() => removeAudio(make({ tracks: { music: level, A1: level } }), 'A9')).toThrow('audio track not found');
  });
});
