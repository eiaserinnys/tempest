import { describe, expect, it } from 'vitest';
import { cutLayout, editDoc, layoutPresetNames, type EditDoc } from '@tempest/contracts';
import { applyInverse, applyOps, layoutPreset, OpError, type OpContext } from '../src/index.js';

const t = (num: number, den = 1) => ({ num, den });
const oldDoc = {
  schema: 'edit/3',
  sequence: { w: 1080, h: 1920, fps: t(25), out_fps: t(25), length: 0 },
  markers: { beat_grid: null, list: [] },
  cuts: [{ id: 'c1', rev: 1, media: 'm1', scene: null, src_in_t: t(0), src_out_t: t(2), seq_in: 0, seq_out: 50, speed: 1, origin: 'new', slot: null, layout: null, motion: { scale: 1, pos: [0.5, 0.5] }, opacity: 1, dissolve_in: 0, dissolve_out: 0 }],
  slates: [],
  text_slots: { sub: { font: 'Pretendard-Bold', size: 64 } },
  texts: { KO: [{ id: 'x1', rev: 1, seq_in: 0, seq_out: 25, text: '안녕', slot: 'sub' }] },
  audio: { tracks: { A1: { kind: 'music', level_db: -18 } }, clips: [{ id: 'a1', rev: 1, track: 'A1', media: 'm1', seq_in: 0, seq_out: 50, src_in_t: t(0), level_db: null, fade_in: 0, fade_out: 0, atempo: 1 }], mutes: [], target: { lufs: -14, tp: -1.5 } },
  outputs: [{ name: 'o1', rev: 1, lang: 'KO', w: 1080, h: 1920, preset: 'x264_crf20_6M', for: 'card' }],
};
const ctx: OpContext = { media: (id) => (['m1', 'm2'].includes(id) ? { duration: 10 } : undefined), scene: () => undefined, music: () => undefined };
const sequences = [{ w: 1080, h: 1920 }, { w: 2560, h: 1440 }];

describe('edit document fields', () => {
  it('reads an old edit/3 document without the new fields', () => {
    const doc = editDoc.parse(oldDoc);
    expect(doc.cuts[0]).toMatchObject({ track: 1, layout: null });
    expect(doc.texts.KO[0]).toMatchObject({ pos: null, size: null, color: null });
    expect(doc.text_slots.sub).toMatchObject({ font: 'Pretendard-Bold', size: 64, anchor: 'center', line_gap: 14, outline: { color: '#000000', width: 3 }, shadow: true, glow: null, pill: null });
    expect(doc.outputs[0].preset).toBe('final');
  });

  it('takes track and layout on cut.add and rejects an invalid layout', () => {
    const doc = editDoc.parse(oldDoc) as EditDoc;
    const layout = layoutPreset('stage', doc.sequence);
    const { doc: next } = applyOps(doc, [{ op: 'cut.add', args: { id: 'c2', media: 'm2', src_in_t: t(0), src_out_t: t(1), seq_in: 0, track: 2, layout, opacity: 0.8 } }], ctx);
    expect(next.cuts.find((cut) => cut.id === 'c2')).toMatchObject({ track: 2, layout, opacity: 0.8 });
    expect(() => applyOps(doc, [{ op: 'cut.add', args: { id: 'c3', media: 'm2', src_in_t: t(0), src_out_t: t(1), layout: { preset: 'full', bg: { kind: 'none' }, panels: [] } } }], ctx)).toThrow(OpError);
    expect(() => applyOps(doc, [{ op: 'cut.set_layout', target_id: 'c1', args: { layout: { preset: 'zoom', bg: { kind: 'black' }, panels: [{ rect: [0, 0, 10, 10], crop: { cx: 0.5, cy: 0.5, h: 1 } }] } } }], ctx)).toThrow(OpError);
    expect(() => applyOps(doc, [{ op: 'cut.set_layout', target_id: 'c1', args: { layout: { ...layout, bg: { kind: 'media' } } } }], ctx)).toThrow(OpError);
  });

  it('keeps blur, brightness and saturation of a blur background on cut.set_layout', () => {
    const doc = editDoc.parse(oldDoc) as EditDoc;
    const bg = { kind: 'blur' as const, blur: 24, brightness: -0.12, saturation: 1 };
    const { doc: next } = applyOps(doc, [{ op: 'cut.set_layout', target_id: 'c1', args: { layout: { ...layoutPreset('wide', doc.sequence), bg } } }], ctx);
    expect(next.cuts[0].layout?.bg).toEqual(bg);
  });

  it('takes pos, size and color on text.add and text.update', () => {
    const doc = editDoc.parse(oldDoc) as EditDoc;
    const { doc: next } = applyOps(doc, [
      { op: 'text.add', args: { id: 'x2', lang: 'KO', seq_in: 0, seq_out: 10, text: '위', pos: [540, 300], size: 80, color: '#FFD400' } },
      { op: 'text.update', target_id: 'x1', args: { color: '#FFFFFF' } },
    ], ctx);
    expect(next.texts.KO).toEqual([expect.objectContaining({ id: 'x1', color: '#FFFFFF' }), expect.objectContaining({ id: 'x2', pos: [540, 300], size: 80, color: '#FFD400' })]);
  });

  it('turns kerning on with text.set_kerning and undoes it back to an absent field', () => {
    const doc = editDoc.parse(oldDoc) as EditDoc;
    const { doc: next, inverse } = applyOps(doc, [{ op: 'text.set_kerning', args: { kerning: true } }], ctx);
    expect(next.kerning).toBe(true);
    expect(applyInverse(next, inverse)).not.toHaveProperty('kerning');
  });

  it('sets grain with project.set_grain, removes it with 0 and rejects other values', () => {
    const doc = editDoc.parse(oldDoc) as EditDoc;
    const { doc: next, inverse } = applyOps(doc, [{ op: 'project.set_grain', args: { grain: 3 } }], ctx);
    expect(next.grain).toBe(3);
    expect(applyInverse(next, inverse)).not.toHaveProperty('grain');
    expect(applyOps(next, [{ op: 'project.set_grain', args: { grain: 0 } }], ctx).doc).not.toHaveProperty('grain');
    for (const grain of [101, -1, 2.5]) expect(() => applyOps(doc, [{ op: 'project.set_grain', args: { grain } }], ctx)).toThrow(OpError);
  });

  it('sets rgb_matrix with project.set_rgb_matrix, removes it with bt709, undoes it and rejects other values', () => {
    const doc = editDoc.parse(oldDoc) as EditDoc;
    const { doc: next, inverse } = applyOps(doc, [{ op: 'project.set_rgb_matrix', args: { matrix: 'bt601' } }], ctx);
    expect(next.rgb_matrix).toBe('bt601');
    expect(applyInverse(next, inverse)).not.toHaveProperty('rgb_matrix');
    expect(applyOps(next, [{ op: 'project.set_rgb_matrix', args: { matrix: 'bt709' } }], ctx).doc).not.toHaveProperty('rgb_matrix');
    expect(() => applyOps(doc, [{ op: 'project.set_rgb_matrix', args: { matrix: 'p3' } }], ctx)).toThrow(OpError);
  });

  it.each(layoutPresetNames)('builds the %s preset with panels inside the sequence', (preset) => {
    for (const sequence of sequences) {
      const layout = layoutPreset(preset, sequence, { bg_media: 'm2' });
      expect(cutLayout.parse(layout)).toEqual(layout);
      expect(layout.preset).toBe(preset);
      for (const [x, y, w, h] of layout.panels.map((panel) => panel.rect)) {
        expect([x, y, w, h].every(Number.isInteger)).toBe(true);
        expect(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= sequence.w && y + h <= sequence.h).toBe(true);
      }
    }
  });
});
