import type { EditDoc, Op } from '../doc/types';

export type Cue = { id: string; rev: number; seq_in: number; seq_out: number; text: string; slot: string | null; pos: [number, number] | null; size: number | null; color: string | null };
export type SlotStyle = { pos?: [number, number]; anchor?: 'center' | 'top' | 'bottom'; anim_in?: { type: string; dur: number }; anim_out?: { type: string; dur: number } } & Record<string, unknown>;

export const cuesOf = (doc: EditDoc) => doc.texts as Record<string, Cue[]>;
export const slotsOf = (doc: EditDoc) => doc.text_slots as Record<string, SlotStyle>;

type Args = Record<string, unknown>;
const findCue = (doc: EditDoc, id?: string) => Object.values(cuesOf(doc)).flat().find((cue) => cue.id === id);

const LOCAL: Record<string, (doc: EditDoc, args: Args, target?: string) => void> = {
  'cut.set_layout': (doc, args, target) => { const cut = doc.cuts.find((c) => c.id === target); if (cut) cut.layout = args.layout; },
  'cut.set_motion': (doc, args, target) => {
    const cut = doc.cuts.find((c) => c.id === target);
    if (cut) cut.motion = { scale: (args.scale as number | undefined) ?? cut.motion.scale, pos: (args.pos as [number, number] | undefined) ?? cut.motion.pos };
  },
  'cut.move': (doc, args, target) => {
    const cut = doc.cuts.find((c) => c.id === target);
    if (!cut || args.seq_in === undefined) return;
    cut.seq_out = (args.seq_in as number) + cut.seq_out - cut.seq_in; cut.seq_in = args.seq_in as number; cut.slot = null;
  },
  'text.add': (doc, args) => {
    if (findCue(doc, args.id as string)) return;
    const cues = cuesOf(doc);
    (cues[args.lang as string] ??= []).push({ id: args.id as string, rev: 0, seq_in: args.seq_in as number, seq_out: args.seq_out as number, text: args.text as string, slot: (args.slot as string | undefined) ?? null, pos: null, size: null, color: null });
  },
  'text.update': (doc, args, target) => { const cue = findCue(doc, target); if (cue) Object.assign(cue, args); },
  'text.remove': (doc, _args, target) => { for (const cues of Object.values(cuesOf(doc))) { const at = cues.findIndex((cue) => cue.id === target); if (at >= 0) cues.splice(at, 1); } },
  'slot.update': (doc, args) => { const slots = slotsOf(doc); slots[args.name as string] = { ...slots[args.name as string], ...(args.style as Args) }; },
  'audio.set_track': (doc, args) => {
    const name = args.track as string; const track = doc.audio.tracks[name];
    doc.audio.tracks[name] = { kind: (args.kind as string | undefined) ?? track?.kind ?? 'music', level_db: (args.level_db as number | undefined) ?? track?.level_db ?? 0 };
  },
  'audio.set_level': (doc, args, target) => {
    if (target) { const clip = doc.audio.clips.find((c) => c.id === target); if (clip) clip.level_db = args.level_db as number; return; }
    const track = doc.audio.tracks[args.track as string]; if (track) track.level_db = args.level_db as number;
  },
};

export function applyLocal(doc: EditDoc, ops: Op[]): EditDoc {
  if (!ops.length) return doc;
  const next = structuredClone(doc);
  for (const op of ops) LOCAL[op.op]?.(next, op.args ?? {}, op.target_id);
  return next;
}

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
  if (!cue.slot) return false;
  if (cue.slot === TITLE_SLOT) return true;
  const style = slotsOf(doc)[cue.slot];
  return style?.anchor === 'top' || (style?.pos !== undefined && style.pos[1] < doc.sequence.h / 2);
}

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
