import { textCue, textSlot, type DocOpArgs, type DocOpName, type EditDoc, type Rational } from '@tempest/contracts';
import { defined, need, OpError, unique, type Handler, type OpContext } from './context.js';
import { reflowSlots } from './grid.js';
import type { TrackOpName } from './ops-track.js';
import { seconds } from './time.js';
import { PRPROJ_AUDIO_PREFIX, PRPROJ_CUE_PREFIX, PRPROJ_SLOT_PREFIX } from './titles.js';

type AudioClip = EditDoc['audio']['clips'][number];
type Name = Exclude<DocOpName, `cut.${string}` | `cell.${string}` | TrackOpName>;
const findSlate = (doc: EditDoc, id: string | undefined) => need(doc.slates.find((slate) => slate.id === id), `slate not found: ${id}`);
const findClip = (doc: EditDoc, id: string | undefined) => need(doc.audio.clips.find((clip) => clip.id === id), `audio clip not found: ${id}`);
function findText(doc: EditDoc, id: string | undefined) {
  for (const cues of Object.values(doc.texts)) { const index = cues.findIndex((cue) => cue.id === id); if (index >= 0) return { cues, index }; }
  throw new OpError(`text not found: ${id}`);
}
function checkSpan(seqIn: number, seqOut: number) { if (seqIn < 0 || seqOut <= seqIn) throw new OpError('seq_out must follow seq_in'); }
function checkClipSource(before: AudioClip, after: AudioClip, fps: Rational, ctx: OpContext) {
  const source = need(ctx.media(after.media), `media not found: ${after.media}`);
  if (after.src_in_t.num < 0) throw new OpError('source range starts before the source');
  const frame = fps.den / fps.num;
  const end = (clip: AudioClip) => seconds(clip.src_in_t) + (clip.seq_out - clip.seq_in) * frame * clip.atempo;
  const further = after.media !== before.media || end(after) > end(before) + 1e-9;
  if (further && source.duration != null && end(after) > source.duration + frame) throw new OpError('source range ends after the source');
}

export const miscHandlers: { [N in Name]: Handler<DocOpArgs<N>> } = {
  'project.set_sequence': (doc, args) => { Object.assign(doc.sequence, defined(args)); },
  'project.set_grain': (doc, args) => { if (args.grain) doc.grain = args.grain; else delete doc.grain; },
  'project.set_rgb_matrix': (doc, args) => { if (args.matrix === 'bt601') doc.rgb_matrix = 'bt601'; else delete doc.rgb_matrix; },
  'marker.set_beat_grid': (doc, args, _t, ctx) => {
    const grid = { ...(doc.markers.beat_grid ?? { bpm: 120, offset_frame: 0, bars: 4, source: null }) };
    if (args.source !== undefined) {
      const music = ctx.music(args.source);
      if (!music && args.bpm === undefined) throw new OpError(`music analysis is not ready: ${args.source}`);
      if (music) { const fps = doc.sequence.fps; grid.bpm = music.bpm; grid.offset_frame = Math.round(music.offset * (fps.num / fps.den)); }
      grid.source = args.source;
    }
    Object.assign(grid, defined({ bpm: args.bpm, offset_frame: args.offset_frame, bars: args.bars }));
    doc.markers.beat_grid = grid;
    return { changed_length: reflowSlots(doc) };
  },
  'marker.add': (doc, args) => { unique(doc.markers.list, args.id); doc.markers.list.push({ id: args.id, rev: 0, frame: args.frame, label: args.label ?? null }); return { id: args.id }; },
  'marker.remove': (doc, _args, target) => {
    doc.markers.list.splice(doc.markers.list.indexOf(need(doc.markers.list.find((m) => m.id === target), `marker not found: ${target}`)), 1);
  },
  'slate.add': (doc, args) => {
    unique(doc.slates, args.id); doc.slates.push({ id: args.id, rev: 0, bg: args.bg, slot: args.slot, text: args.text, preset: args.preset ?? 'slate' }); return { id: args.id };
  },
  'slate.update': (doc, args, target) => { Object.assign(findSlate(doc, target), defined(args)); },
  'slate.remove': (doc, _args, target) => { doc.slates.splice(doc.slates.indexOf(findSlate(doc, target)), 1); },
  'text.add': (doc, args) => {
    checkSpan(args.seq_in, args.seq_out);
    unique(Object.values(doc.texts).flat(), args.id);
    (doc.texts[args.lang] ??= []).push(textCue.parse({ ...args, id: args.id, rev: 0, slot: args.slot ?? null }));
    return { id: args.id };
  },
  'text.update': (doc, args, target) => {
    const { cues, index } = findText(doc, target); const cue = Object.assign(cues[index], defined(args)); checkSpan(cue.seq_in, cue.seq_out);
  },
  'text.remove': (doc, _args, target) => { const { cues, index } = findText(doc, target); cues.splice(index, 1); },
  'text.import_ass': (doc, args) => {
    const otherSlots = new Set(Object.entries(doc.texts).filter(([lang]) => lang !== args.lang).flatMap(([, cues]) => cues.map((cue) => cue.slot)));
    if (args.replace) {
      for (const cue of doc.texts[args.lang] ?? []) if (cue.slot && !otherSlots.has(cue.slot)) delete doc.text_slots[cue.slot];
      doc.texts[args.lang] = [];
    }
    const names = new Map<string, string>();
    for (const [name, style] of Object.entries(args.slots)) {
      let target = name; let suffix = 2;
      while (doc.text_slots[target]) target = `${name}_${suffix++}`;
      names.set(name, target); doc.text_slots[target] = style;
    }
    for (const cue of args.cues) {
      unique(Object.values(doc.texts).flat(), cue.id);
      (doc.texts[args.lang] ??= []).push({ ...cue, slot: cue.slot ? names.get(cue.slot) ?? cue.slot : null });
    }
    doc.wrap_style = args.wrap_style;
  },
  'text.set_kerning': (doc, args) => { doc.kerning = args.kerning; },
  'slot.update': (doc, args) => {
    const style = textSlot.safeParse({ ...(doc.text_slots[args.name] ?? {}), ...args.style });
    if (!style.success) throw new OpError(style.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join(', '));
    doc.text_slots[args.name] = style.data;
  },
  'audio.set_track': (doc, args) => {
    const track = doc.audio.tracks[args.track];
    doc.audio.tracks[args.track] = { kind: args.kind ?? track?.kind ?? 'music', level_db: args.level_db ?? track?.level_db ?? 0 };
  },
  'audio.add_clip': (doc, args, _t, ctx) => {
    need(ctx.media(args.media), `media not found: ${args.media}`); unique(doc.audio.clips, args.id); checkSpan(args.seq_in, args.seq_out);
    doc.audio.tracks[args.track] ??= { kind: 'music', level_db: 0 };
    doc.audio.clips.push({ id: args.id, rev: 0, track: args.track, media: args.media, seq_in: args.seq_in, seq_out: args.seq_out, src_in_t: args.src_in_t ?? { num: 0, den: 1 }, level_db: args.level_db ?? null, fade_in: args.fade_in ?? 0, fade_out: args.fade_out ?? 0, atempo: args.atempo ?? 1, ...defined({ muted: args.muted, target_lufs: args.target_lufs }) });
    return { id: args.id };
  },
  'audio.update_clip': (doc, args, target, ctx) => {
    const clip = findClip(doc, target); const before = { ...clip };
    Object.assign(clip, defined(args)); checkSpan(clip.seq_in, clip.seq_out); checkClipSource(before, clip, doc.sequence.fps, ctx);
    doc.audio.tracks[clip.track] ??= { kind: 'music', level_db: 0 };
  },
  'audio.remove_clip': (doc, _args, target) => { doc.audio.clips.splice(doc.audio.clips.indexOf(findClip(doc, target)), 1); },
  'audio.set_level': (doc, args, target) => {
    if (target !== undefined) { findClip(doc, target).level_db = args.level_db; return; }
    need(doc.audio.tracks[args.track ?? ''], `audio track not found: ${args.track}`).level_db = args.level_db;
  },
  'audio.set_fade': (doc, args, target) => { Object.assign(findClip(doc, target), defined(args)); },
  'audio.mute_range': (doc, args) => { checkSpan(args.from, args.to); doc.audio.mutes.push({ track: args.track, from: args.from, to: args.to }); },
  'audio.set_narration': (doc, args, target) => { findClip(doc, target).atempo = args.atempo; },
  'audio.set_target': (doc, args) => { Object.assign(doc.audio.target, defined(args)); },
  'output.upsert': (doc, args) => {
    const existing = doc.outputs.find((output) => output.name === args.name);
    if (existing) { Object.assign(existing, defined(args)); return; }
    doc.outputs.push({ rev: 0, lang: 'KO', w: doc.sequence.w, h: doc.sequence.h, preset: 'final', for: 'card', ...defined(args), name: args.name });
  },
  'output.remove': (doc, _args, target) => {
    doc.outputs.splice(doc.outputs.indexOf(need(doc.outputs.find((output) => output.name === target), `output not found: ${target}`)), 1);
  },
  'prproj.clear': (doc, args) => {
    doc.cuts = doc.cuts.filter((cut) => cut.origin !== 'prproj');
    doc.audio.clips = doc.audio.clips.filter((clip) => !clip.id.startsWith(PRPROJ_AUDIO_PREFIX) && !args.audio_ids.includes(clip.id));
    for (const [lang, cues] of Object.entries(doc.texts)) doc.texts[lang] = cues.filter((cue) => !cue.id.startsWith(PRPROJ_CUE_PREFIX));
    const used = new Set(Object.values(doc.texts).flat().map((cue) => cue.slot));
    for (const name of Object.keys(doc.text_slots)) if (name.startsWith(PRPROJ_SLOT_PREFIX) && !used.has(name)) delete doc.text_slots[name];
  },
};
