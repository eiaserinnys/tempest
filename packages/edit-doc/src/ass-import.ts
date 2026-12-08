import { textSlot, type TextCue, type TextSlot } from '@tempest/contracts';
import type { Fps } from './time.js';

type RawTag = { name: string; value: string };
type Override = NonNullable<TextCue['ass_overrides']>[number];
type Step = NonNullable<TextCue['steps']>[number];
const names = ['fscx', 'fscy', 'clip', 'frz', 'fade', 'fad', 'pos', 'an', 'fs', '3c', 'c', 'p', 't'];

function tagsOf(block: string): RawTag[] {
  const tags: RawTag[] = [];
  let index = 0;
  while (index < block.length) {
    if (block[index] !== '\\') {
      const next = block.indexOf('\\', index);
      tags.push({ name: '', value: block.slice(index, next < 0 ? undefined : next) });
      index = next < 0 ? block.length : next;
      continue;
    }
    index++;
    const name = names.find((candidate) => block.startsWith(candidate, index)) ?? (/^[\da-z]+/i.exec(block.slice(index))?.[0] ?? '');
    index += name.length;
    const start = index; let depth = 0;
    while (index < block.length) {
      if (block[index] === '(') depth++;
      if (block[index] === ')') depth--;
      if (block[index] === '\\' && depth === 0) break;
      index++;
    }
    tags.push({ name, value: block.slice(start, index) });
  }
  return tags;
}
function typedTag(tag: RawTag): Override['tags'][number] {
  const value = tag.value;
  if (['an', 'fs', 'p', 'frz', 'fscx', 'fscy'].includes(tag.name) && /^-?\d+(?:\.\d+)?$/.test(value)) return { ...tag, value: Number(value) };
  if (tag.name === 'clip' || tag.name === 'fad') {
    const numbers = /^\(([-\d.,]+)\)$/.exec(value)?.[1].split(',').map(Number);
    if (numbers && numbers.every(Number.isFinite)) {
      if (tag.name === 'fad' && numbers.length === 2) return { ...tag, value: [numbers[0], numbers[1]] };
      if (tag.name === 'clip' && numbers.length === 4) return { ...tag, value: [numbers[0], numbers[1], numbers[2], numbers[3]] };
    }
  }
  if (tag.name === 't') {
    const transition = /^\((-?\d+),(-?\d+),(.*)\)$/.exec(value);
    if (transition) {
      const nested = tagsOf(transition[3]).map(typedTag);
      if (nested.every((item) => typeof item.value !== 'object' || Array.isArray(item.value))) {
        return { name: tag.name, value: { start_ms: Number(transition[1]), end_ms: Number(transition[2]), tags: nested as { name: string; value: string | number | [number, number] | [number, number, number, number] }[] } };
      }
    }
  }
  return tag;
}

function color(value: string) {
  const hex = value.replace(/^&H/i, '').replace(/&$/, '').padStart(8, '0');
  return { color: `#${hex.slice(6, 8)}${hex.slice(4, 6)}${hex.slice(2, 4)}`.toUpperCase(), alpha: parseInt(hex.slice(0, 2), 16) };
}
function ms(value: string) {
  const match = /^(\d+):(\d+):(\d+)[.](\d+)$/.exec(value.trim());
  if (!match) throw new Error(`invalid ASS time: ${value}`);
  return (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000 + Number(`0.${match[4]}`) * 1000;
}
function shiftTransform(value: string, shift: number) {
  if (!shift) return value;
  return value.replace(/^\((-?\d+),(-?\d+),/, (_, a: string, b: string) => `(${Number(a) - shift},${Number(b) - shift},`);
}
type Snap = { start: number; end: number; duration: number };
function shiftFade(tag: RawTag, snap: Snap): RawTag {
  const values = /^\(([-\d.,\s]+)\)$/.exec(tag.value)?.[1].split(',').map(Number);
  if (tag.name === 'fad' && values?.length === 2) {
    const [fadeIn, fadeOut] = values;
    if (!snap.start && (!snap.end || !fadeOut)) return tag;
    const times = [0, fadeIn, snap.duration - fadeOut, snap.duration].map((time) => time - snap.start);
    return { name: 'fade', value: `(255,0,255,${times.join(',')})` };
  }
  if (tag.name === 'fade' && values?.length === 7 && snap.start) {
    return { name: 'fade', value: `(${values.map((value, index) => (index < 3 ? value : value - snap.start)).join(',')})` };
  }
  return tag;
}
function parseBody(body: string, snap: Snap) {
  let text = ''; const overrides: Override[] = []; const move: Omit<Step, 'offset'> = {};
  for (const part of body.split(/(\{[^}]*\})/)) {
    if (!part) continue;
    if (!part.startsWith('{')) {
      text += part.replace(/\\[Nn]/g, '\n').replace(/\\h/g, '\u00a0');
      continue;
    }
    const tags: Override['tags'] = [];
    for (const tag of tagsOf(part.slice(1, -1))) {
      if (tag.name === 'pos') {
        const m = /^\(([-\d.]+),([-\d.]+)\)$/.exec(tag.value);
        if (m) { move.pos = [Number(m[1]), Number(m[2])]; continue; }
      }
      if (tag.name === 'frz' || tag.name === 'fscx' || tag.name === 'fscy') {
        const key = tag.name === 'frz' ? 'angle' : tag.name === 'fscx' ? 'scale_x' : 'scale_y';
        move[key] = Number(tag.value); continue;
      }
      if (tag.name === 't') tag.value = shiftTransform(tag.value, snap.start);
      tags.push(typedTag(shiftFade(tag, snap)));
    }
    if (tags.length) overrides.push({ at: text.length, tags });
  }
  return { text, overrides, move };
}
function isEntrance(tag: Override['tags'][number]) {
  return tag.name === 't' || tag.name === 'fad';
}
function withoutEntrance(overrides: Override[]) {
  return overrides.map((block) => ({ ...block, tags: block.tags.filter((tag) => !isEntrance(tag)) })).filter((block) => block.tags.length);
}

export function importAss(ass: string, fps: Fps) {
  const slots: Record<string, TextSlot> = {}; const cues: TextCue[] = []; const warnings: string[] = [];
  let section = ''; let styleFields: string[] = []; let eventFields: string[] = []; let wrapStyle = 0;
  const playRes: { w?: number; h?: number } = {};
  const toFrame = (time: number) => Math.ceil(time * fps.num / (fps.den * 1000) - 1e-8);
  const writtenMs = (frame: number) => Math.floor(frame * fps.den * 100 / fps.num + 1e-8) * 10;
  for (const line of ass.replace(/^﻿/, '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) { section = trimmed.toLowerCase(); continue; }
    if (section === '[script info]' && /^WrapStyle:/i.test(trimmed)) wrapStyle = Number(trimmed.split(':')[1].trim());
    if (section === '[script info]' && /^PlayRes[XY]:/i.test(trimmed)) {
      const [key, value] = trimmed.split(':');
      playRes[key.toLowerCase().endsWith('x') ? 'w' : 'h'] = Number(value.trim());
    }
    if (/^Format:/i.test(trimmed)) {
      const fields = trimmed.slice(7).split(',').map((field) => field.trim().toLowerCase());
      if (section === '[v4+ styles]') styleFields = fields;
      if (section === '[events]') eventFields = fields;
      continue;
    }
    if (section === '[v4+ styles]' && /^Style:/i.test(trimmed)) {
      const fields = Object.fromEntries(styleFields.map((key, i) => [key, trimmed.slice(6).split(',')[i]?.trim() ?? '']));
      for (const [field, expected] of Object.entries({ italic: '0', underline: '0', strikeout: '0', scalex: '100', scaley: '100', spacing: '0', angle: '0', encoding: '1' })) {
        if (fields[field] && fields[field] !== expected) warnings.push(`ASS style ${fields.name}: ${field} was not retained`);
      }
      const primary = color(fields.primarycolour); const outline = color(fields.outlinecolour); const back = color(fields.backcolour);
      slots[fields.name] = textSlot.parse({ font: fields.fontname, size: Number(fields.fontsize), color: primary.color, primary_alpha: primary.alpha,
        secondary_color: fields.secondarycolour, bold: Number(fields.bold), border_style: Number(fields.borderstyle),
        outline: { color: outline.color, width: Number(fields.outline) }, outline_alpha: outline.alpha,
        back_color: back.color, back_alpha: back.alpha, shadow: Number(fields.shadow) !== 0, shadow_depth: Number(fields.shadow),
        alignment: Number(fields.alignment), margin_l: Number(fields.marginl), margin_r: Number(fields.marginr), margin_v: Number(fields.marginv) });
      continue;
    }
    if (section !== '[events]' || !/^Dialogue:/i.test(trimmed)) continue;
    const values = trimmed.slice(9).trimStart().split(',');
    const row: Record<string, string> = {}; eventFields.forEach((key, i) => { row[key] = i === eventFields.length - 1 ? values.slice(i).join(',') : values[i]?.trim() ?? ''; });
    if (!slots[row.style]) warnings.push(`ASS event ${cues.length + 1}: style ${row.style} was not found`);
    if (row.name || row.effect || ['marginl', 'marginr', 'marginv'].some((key) => Number(row[key] || 0) !== 0)) warnings.push(`ASS event ${cues.length + 1}: name, margins or effect were not retained`);
    const startMs = ms(row.start); const endMs = ms(row.end); const start = toFrame(startMs); const end = toFrame(endMs);
    const shift = Math.round(writtenMs(start) - startMs);
    const body = parseBody(row.text, { start: shift, end: Math.round(writtenMs(end) - endMs), duration: Math.round(endMs - startMs) });
    const prior = cues[cues.length - 1];
    const rewritten = [...(prior?.ass_overrides ?? []), ...body.overrides].some((block) => block.tags.some((tag) => tag.name === 'fade'));
    const entersAgain = body.overrides.some((block) => block.tags.some(isEntrance));
    const canJoin = !rewritten && !entersAgain && prior && prior.slot === row.style && prior.layer === Number(row.layer) && prior.seq_out === start && prior.text === body.text &&
      JSON.stringify(withoutEntrance(prior.ass_overrides ?? [])) === JSON.stringify(body.overrides);
    if (canJoin) {
      prior.steps ??= [{ offset: 0, ...(prior.pos ? { pos: prior.pos } : {}), ...(prior.angle !== undefined ? { angle: prior.angle } : {}), ...(prior.scale_x !== undefined ? { scale_x: prior.scale_x } : {}), ...(prior.scale_y !== undefined ? { scale_y: prior.scale_y } : {}) }];
      prior.steps.push({ offset: start - prior.seq_in, ...body.move }); prior.seq_out = end;
    } else {
      cues.push({ id: `ass_${cues.length + 1}`, rev: 0, seq_in: start, seq_out: end, text: body.text, slot: row.style || null,
        pos: body.move.pos ?? null, size: null, color: null, angle: body.move.angle, scale_x: body.move.scale_x, scale_y: body.move.scale_y,
        layer: Number(row.layer), ass_overrides: body.overrides });
    }
    if (shift) warnings.push(`ASS time ${row.start} aligned to frame ${start}`);
  }
  return { slots, cues, wrapStyle, playRes, warnings };
}
