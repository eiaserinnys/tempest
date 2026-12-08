import type { EditDoc, Op } from '../doc/types';

export type Cue = { id: string; rev: number; seq_in: number; seq_out: number; text: string; slot: string | null; pos: [number, number] | null; size: number | null; color: string | null; alignment?: number };
export type SlotStyle = { pos?: [number, number]; anchor?: 'center' | 'top' | 'bottom'; alignment?: number; anim_in?: { type: string; dur: number }; anim_out?: { type: string; dur: number } } & Record<string, unknown>;

export const cuesOf = (doc: EditDoc) => doc.texts as Record<string, Cue[]>;
export const slotsOf = (doc: EditDoc) => doc.text_slots as Record<string, SlotStyle>;

const findCue = (doc: EditDoc, id?: string) => Object.values(cuesOf(doc)).flat().find((cue) => cue.id === id);

export function revOf(doc: EditDoc, op: Op): number | undefined {
  const family = op.op.split('.')[0];
  if (!op.target_id) return undefined;
  if (family === 'cut') return doc.cuts.find((c) => c.id === op.target_id)?.rev;
  if (family === 'text') return findCue(doc, op.target_id)?.rev;
  if (family === 'audio') return doc.audio.clips.find((c) => c.id === op.target_id)?.rev;
  return undefined;
}

export const TITLE_SLOT = 'title';
export const CAPTION_SLOT = 'caption';

export function isTitle(doc: EditDoc, cue: Cue) {
  const style = cue.slot ? slotsOf(doc)[cue.slot] : undefined;
  if (cue.slot === TITLE_SLOT || (cue.alignment ?? style?.alignment ?? 0) >= 7) return true;
  return style?.anchor === 'top' || (style?.pos !== undefined && style.pos[1] < doc.sequence.h / 2);
}

export const numberedCuts = (doc: EditDoc) => [...doc.cuts].sort((a, b) => a.seq_in - b.seq_in).map((cut, index) => ({ cut, number: String(index + 1).padStart(2, '0') }));

export const byLang = (a: string, b: string) => (a === 'KO' ? -1 : b === 'KO' ? 1 : a.localeCompare(b));

export function packRows(cues: Cue[]) {
  const rows = new Map<string, number>(); const ends = [0, 0];
  for (const cue of [...cues].sort((a, b) => a.seq_in - b.seq_in)) {
    const row = cue.seq_in >= ends[0] ? 0 : 1;
    rows.set(cue.id, row); ends[row] = Math.max(ends[row], cue.seq_out);
  }
  return { rows, split: [...rows.values()].includes(1) };
}

export function langsOf(doc: EditDoc) {
  const outputs = (doc.outputs as { lang?: string }[]).map((output) => output.lang).filter((lang): lang is string => Boolean(lang));
  const langs = [...new Set(['KO', 'EN', ...Object.keys(doc.texts), ...outputs])];
  return langs.sort(byLang);
}
