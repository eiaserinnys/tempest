import { textSlot, type EditDoc, type TextCue, type TextSlot } from '@tempest/contracts';
import { slateSpans } from './grid.js';
import { resolveTextSlot } from './text-slot.js';

const pad = (n: number | string, width = 2) => String(n).padStart(width, '0');
const pillBorder = 8;
const assColor = (color: string, alpha = 0) => `&H${pad(alpha.toString(16), 2)}${color.slice(5, 7)}${color.slice(3, 5)}${color.slice(1, 3)}`.toUpperCase();
const inlineColor = (color: string) => `&H${color.slice(5, 7)}${color.slice(3, 5)}${color.slice(1, 3)}&`.toUpperCase();
function time(frame: number, doc: EditDoc) {
  const centis = Math.floor(frame * doc.sequence.fps.den * 100 / doc.sequence.fps.num + 1e-8);
  const seconds = Math.floor(centis / 100);
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}.${pad(centis % 100)}`;
}
function style(name: string, slot: TextSlot, width: number) {
  const pill = slot.pill; const primary = pill?.fg ?? slot.color;
  const alignment = slot.alignment ?? ({ top: 8, center: 5, bottom: 2 } as const)[slot.anchor];
  const margin = Math.max(0, Math.round((width - (slot.max_width ?? width)) / 2));
  return ['Style:', name, slot.font, slot.size ?? 80, assColor(primary, slot.primary_alpha), slot.secondary_color ?? assColor(primary, slot.primary_alpha),
    assColor(pill?.bg ?? slot.outline?.color ?? '#000000', slot.outline_alpha), assColor(slot.back_color ?? '#000000', slot.back_alpha),
    slot.bold ?? -1, 0, 0, 0, 100, 100, 0, 0, pill ? 3 : slot.border_style ?? 1,
    pill ? pillBorder : slot.outline?.width ?? 0, slot.shadow_depth ?? (slot.shadow ? 2 : 0), alignment,
    slot.margin_l ?? margin, slot.margin_r ?? margin, slot.margin_v ?? 0, 1].join(',').replace('Style:,', 'Style: ');
}
const framesMs = (doc: EditDoc, frames: number, fallback: number) => frames ? Math.round(frames * doc.sequence.fps.den * 1000 / doc.sequence.fps.num) : fallback;
export function cueFade(cue: TextCue, slot: TextSlot, doc: EditDoc) {
  const override = cue.ass_overrides?.flatMap((block) => block.tags).find((tag) => tag.name === 'fad' && Array.isArray(tag.value) && tag.value.length === 2);
  if (override) return { in: (override.value as number[])[0], out: (override.value as number[])[1] };
  if (cue.ass_overrides) return { in: 0, out: 0 };
  const enter = slot.anim_in; const leave = slot.anim_out;
  return { in: enter.type !== 'none' ? framesMs(doc, enter.dur, enter.type === 'pop' ? 80 : 120) : 0, out: leave.type === 'fade' ? framesMs(doc, leave.dur, 180) : 0 };
}
type Tag = NonNullable<TextCue['ass_overrides']>[number]['tags'][number];
function tagString(tag: Tag): string {
  const value = typeof tag.value === 'object' && !Array.isArray(tag.value)
    ? `(${tag.value.start_ms},${tag.value.end_ms},${tag.value.tags.map(tagString).join('')})`
    : Array.isArray(tag.value) ? `(${tag.value.join(',')})` : String(tag.value);
  return tag.name ? `\\${tag.name}${value}` : value;
}
function body(cue: TextCue, stepIndex: number, count: number, doc: EditDoc, slot: TextSlot, glow = false) {
  const step = cue.steps?.[stepIndex]; let pos = step?.pos ?? (step ? undefined : cue.pos ?? slot.pos);
  if (pos && slot.pill && !cue.ass_overrides) {
    const offset = slot.anchor === 'top' ? pillBorder : slot.anchor === 'bottom' ? -pillBorder : 0;
    pos = [pos[0], pos[1] + offset];
  }
  const angle = step?.angle ?? (step ? undefined : cue.angle);
  const sx = step?.scale_x ?? (step ? undefined : cue.scale_x); const sy = step?.scale_y ?? (step ? undefined : cue.scale_y);
  const tags: string[] = [];
  if (cue.alignment !== undefined) tags.push(`\\an${cue.alignment}`);
  if (!cue.ass_overrides && stepIndex === 0 && slot.anim_in.type === 'slide') {
    const target = pos ?? [doc.sequence.w / 2, doc.sequence.h / 2];
    const duration = slot.anim_in.dur ? Math.round(slot.anim_in.dur * doc.sequence.fps.den * 1000 / doc.sequence.fps.num) : 350;
    tags.push(`\\move(${target[0]},${target[1] + 55},${target[0]},${target[1]},0,${duration})`);
  } else if (pos) tags.push(`\\pos(${pos[0]},${pos[1]})`);
  if (angle !== undefined) tags.push(`\\frz${angle}`);
  if (sx !== undefined) tags.push(`\\fscx${sx}`);
  if (sy !== undefined) tags.push(`\\fscy${sy}`);
  if (cue.size !== null) tags.push(`\\fs${cue.size}`);
  if (cue.color !== null) tags.push(`\\c${inlineColor(cue.color)}`);
  if (!cue.ass_overrides) {
    const enter = slot.anim_in; const fade = cueFade(cue, slot, doc);
    const fadeIn = stepIndex === 0 ? fade.in : 0;
    const fadeOut = stepIndex === count - 1 ? fade.out : 0;
    if (fadeIn || fadeOut) tags.push(`\\fad(${fadeIn},${fadeOut})`);
    if (stepIndex === 0 && enter.type === 'pop') tags.push(`\\fscx124\\fscy124\\t(0,${framesMs(doc, enter.dur, 180)},\\fscx100\\fscy100)`);
    if (slot.max_width) tags.push('\\q0');
    if (glow && slot.glow) tags.push(`\\c${inlineColor(slot.glow)}\\3c${inlineColor(slot.glow)}\\bord12\\blur12\\shad0`);
  }
  const blocks = (cue.ass_overrides ?? []).map((block) => {
    const values = block.tags.flatMap((tag) => {
      if (tag.name === 't' && stepIndex > 0) return [];
      if (tag.name === 'fad' && count > 1) {
        if (Array.isArray(tag.value) && tag.value.length === 2) return [{ ...tag, value: [stepIndex === 0 ? tag.value[0] : 0, stepIndex === count - 1 ? tag.value[1] : 0] as [number, number] }];
      }
      return [tag];
    });
    return { at: block.at, value: values.length ? `{${values.map(tagString).join('')}}` : '' };
  });
  const lineBreak = !cue.ass_overrides && slot.line_gap > 0
    ? `\\N{\\fs${slot.line_gap}}\\h\\N{\\fs${cue.size ?? slot.size ?? 80}}` : '\\N';
  const escapeText = (value: string) => value.replace(/\n/g, lineBreak).replace(/\u00a0/g, '\\h');
  let text = ''; let cursor = 0;
  for (const block of blocks) {
    text += escapeText(cue.text.slice(cursor, block.at)) + block.value;
    cursor = block.at;
  }
  text += escapeText(cue.text.slice(cursor));
  return `${tags.length ? `{${tags.join('')}}` : ''}${text}`;
}

export function writeAss(doc: EditDoc, lang: string) {
  const unstyled = textSlot.parse({});
  const slots: Record<string, TextSlot> = { Default: unstyled, ...doc.text_slots };
  const cues = (doc.texts[lang] ?? []).map((cue) => ({ cue, ...resolveTextSlot(cue.slot, slots, unstyled, doc.sequence) }));
  const styles: Record<string, TextSlot> = { ...slots, ...Object.fromEntries(cues.map(({ name, slot }) => [name, slot])) };
  const lines = ['[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${doc.sequence.w}`, `PlayResY: ${doc.sequence.h}`,
    `WrapStyle: ${doc.wrap_style ?? 2}`, 'ScaledBorderAndShadow: yes',
    ...(doc.kerning ? ['Kerning: yes'] : []), '', '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...Object.entries(styles).map(([name, value]) => style(name, value, doc.sequence.w)), '', '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'];
  const event = (layer: number, start: number, end: number, name: string, value: string) =>
    lines.push(`Dialogue: ${layer},${time(start, doc)},${time(end, doc)},${name},,0,0,0,,${value}`);
  for (const { slate, start, end } of slateSpans(doc)) {
    const background = slate.bg === 'black' ? '#000000' : slate.bg;
    event(0, start, end, 'Default', `{\\an7\\pos(0,0)\\bord0\\shad0\\c${inlineColor(background)}\\p1}m 0 0 l ${doc.sequence.w} 0 ${doc.sequence.w} ${doc.sequence.h} 0 ${doc.sequence.h}{\\p0}`);
    event(1, start, end, 'Default', `{\\an5\\pos(${doc.sequence.w / 2},${doc.sequence.h / 2})}${(slate.text[lang] ?? '').replace(/\n/g, '\\N')}`);
  }
  for (const { cue, name, slot } of cues) {
    const steps = cue.steps?.length ? cue.steps : [{ offset: 0 }];
    for (let index = 0; index < steps.length; index++) {
      const start = cue.seq_in + steps[index].offset; const end = index + 1 < steps.length ? cue.seq_in + steps[index + 1].offset : cue.seq_out;
      if (end > start) {
        if (slot.glow && !slot.pill && !cue.ass_overrides) event(cue.layer ?? 0, start, end, name, body(cue, index, steps.length, doc, slot, true));
        event(cue.layer ?? 0, start, end, name, body(cue, index, steps.length, doc, slot));
      }
    }
  }
  return `${lines.join('\n')}\n`;
}
