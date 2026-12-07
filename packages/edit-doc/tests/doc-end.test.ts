import { describe, expect, it } from 'vitest';
import type { EditDoc } from '@tempest/contracts';
import { docEnd } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const F60 = t(60000, 1001);

function docWith(extra: { length?: number; cuts?: number[]; clips?: number[]; cues?: number[]; slates?: number[]; grid?: boolean } = {}): EditDoc {
  const { length = 0, cuts = [], clips = [], cues = [], slates = [], grid = slates.length > 0 } = extra;
  return {
    schema: 'edit/3', sequence: { w: 1920, h: 1080, fps: F60, out_fps: F60, length },
    markers: { beat_grid: grid ? { bpm: 120, offset_frame: 10, bars: 4, source: null } : null, list: [] },
    cuts: cuts.map((end, i) => ({
      id: `c${i}`, rev: 1, media: 'm', scene: null, src_in_t: t(0), src_out_t: t(10), seq_in: 0, seq_out: end, speed: 1, track: 1, origin: 'new', slot: null, layout: null,
      motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0,
    })),
    slates: slates.map((to, i) => ({ id: `s${i}`, rev: 1, bg: 'black', slot: { from_marker: 0, to_marker: to }, text: {}, preset: 'plain' })),
    text_slots: {},
    texts: { KO: cues.map((end, i) => ({ id: `x${i}`, rev: 1, seq_in: 0, seq_out: end, text: 'A', slot: null, pos: null, size: null, color: null })) },
    audio: {
      tracks: { A1: { kind: 'music', level_db: 0 } },
      clips: clips.map((end, i) => ({ id: `a${i}`, rev: 1, track: 'A1', media: 'mm', seq_in: 0, seq_out: end, src_in_t: t(0), level_db: null, fade_in: 0, fade_out: 0, atempo: 1 })),
      mutes: [], target: { lufs: -14, tp: -1.5 },
    },
    outputs: [],
  } as unknown as EditDoc;
}

const slateEnd = (to: number) => 10 + Math.floor((to * 60 * F60.num) / (120 * F60.den) + 0.5);

describe('docEnd', () => {
  it('doc-end: an empty document ends at 0', () => {
    expect(docEnd(docWith())).toBe(0);
  });
  it('doc-end: sequence.length wins when it is set', () => {
    expect(docEnd(docWith({ length: 500, cuts: [100], clips: [900] }))).toBe(500);
  });
  it('doc-end: takes the largest end of cuts, sound clips and captions', () => {
    expect(docEnd(docWith({ cuts: [120, 80] }))).toBe(120);
    expect(docEnd(docWith({ cuts: [120], clips: [420] }))).toBe(420);
    expect(docEnd(docWith({ cuts: [120], clips: [300], cues: [350] }))).toBe(350);
    expect(docEnd(docWith({ clips: [419] }))).toBe(419);
    expect(docEnd(docWith({ cues: [77] }))).toBe(77);
  });
  it('doc-end: counts slate ends from the beat grid like the worker', () => {
    expect(docEnd(docWith({ slates: [4] }))).toBe(slateEnd(4));
    expect(docEnd(docWith({ cuts: [900], slates: [8] }))).toBe(900);
    expect(docEnd(docWith({ cuts: [10], clips: [20], cues: [30], slates: [12] }))).toBe(slateEnd(12));
  });
  it('doc-end: ignores slates when there is no beat grid', () => {
    expect(docEnd(docWith({ cuts: [50], slates: [8], grid: false }))).toBe(50);
  });
});
