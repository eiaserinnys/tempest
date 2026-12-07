import { describe, expect, it } from 'vitest';
import { editDoc, type EditDoc, type Op } from '@tempest/contracts';
import { applyInverse, applyOps, type OpContext } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const stored = {
  schema: 'edit/3',
  sequence: { w: 1920, h: 1080, fps: t(60), out_fps: t(60), length: 1200 },
  markers: { beat_grid: null, list: [] },
  cuts: [{ id: 'c1', rev: 1, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(2), seq_in: 0, seq_out: 120, speed: 1, track: 1, origin: 'new', slot: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 }],
  slates: [], text_slots: {}, texts: {},
  audio: { tracks: {}, clips: [], mutes: [], target: { lufs: -14, tp: -1.5 } },
  outputs: [],
};
const base: EditDoc = editDoc.parse(stored);
const ctx: OpContext = { media: () => ({ duration: 10 }), scene: () => ({ media: 'm1', in_t: t(3), out_t: t(5) }), music: () => undefined };
const run = (doc: EditDoc, op: Op) => applyOps(doc, [op], ctx);
const find = (doc: EditDoc, id: string) => doc.cuts.find((c) => c.id === id)!;

describe('cut-sound', () => {
  it('cut-sound: a stored cut without audio reads as silent', () => {
    expect(find(base, 'c1').audio).toBeNull();
  });
  it('cut-sound: cut.set_audio turns the sound on and off and the inverse restores each step', () => {
    const on = run(base, { op: 'cut.set_audio', target_id: 'c1', args: { audio: { level_db: -6 } } });
    expect(find(on.doc, 'c1').audio).toEqual({ level_db: -6 });
    expect(applyInverse(on.doc, on.inverse)).toEqual(base);
    const off = run(on.doc, { op: 'cut.set_audio', target_id: 'c1', args: { audio: null } });
    expect(find(off.doc, 'c1').audio).toBeNull();
    expect(applyInverse(off.doc, off.inverse)).toEqual(on.doc);
  });
  it('cut-sound: cut.add_from_scene and cut.add carry audio onto the new cut', () => {
    const scene = run(base, { op: 'cut.add_from_scene', args: { id: 'c2', scene_id: 's1', seq_in: 200, audio: { level_db: 0 } } });
    expect(find(scene.doc, 'c2').audio).toEqual({ level_db: 0 });
    const file = run(base, { op: 'cut.add', args: { id: 'c3', media: 'm1', src_in_t: t(0), src_out_t: t(1), seq_in: 200, audio: { level_db: 0 } } });
    expect(find(file.doc, 'c3').audio).toEqual({ level_db: 0 });
  });
  it('cut-sound: cut.move keeps the audio of the cut', () => {
    const added = run(base, { op: 'cut.add_from_scene', args: { id: 'c2', scene_id: 's1', seq_in: 200, audio: { level_db: -3 } } });
    const moved = run(added.doc, { op: 'cut.move', target_id: 'c2', args: { seq_in: 900, track: 2 } });
    expect(find(moved.doc, 'c2')).toMatchObject({ seq_in: 900, track: 2, audio: { level_db: -3 } });
  });
});
