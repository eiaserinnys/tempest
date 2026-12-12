import { textSlot, type EditDoc, type TextCue, type TextSlot } from '@tempest/contracts';
import { slateSpans } from './grid.js';
import { resolveTextSlot } from './text-slot.js';
import { docEnd } from './time.js';

export type DocWarning = {
  code: 'blank_span' | 'line_unread' | 'text_below_floor' | 'outside_safe_zone' | 'film_silent' | 'cue_overlap' | 'font_missing';
  severity: 'warning';
  time: number; frame: number; end_time: number; end_frame: number;
  target: { kind: 'sequence' } | { kind: 'text'; id: string; lang: string };
  message: string;
};
type Span = [number, number];
type Point = [number, number];
type Warn = (code: DocWarning['code'], span: Span, target: DocWarning['target'], message: string) => void;

const BLANK_MIN_SEC = 0.5;
const SILENT_MAX_SEC = 15;
const SHORT_LINE_WORDS = 2;
const SHORT_LINE_SEC = 0.4;
const LAST_LINE_SEC = 2;
const READ_TOLERANCE_SEC = 1 / 30;
const SIZE_FLOOR_RATIO = 0.026;
const SIZE_TOLERANCE_PX = 0.5;
const SIZE_MIN_SHOWN_SEC = 0.5;
const SAFE_INSET = 0.1;
const SAFE_TOLERANCE_PX = 1;
const ASS_DEFAULT_SIZE = 80;

const seconds = (frames: number, doc: EditDoc) => (frames * doc.sequence.fps.den) / doc.sequence.fps.num;
const millis = (frames: number, doc: EditDoc) => Math.round(seconds(frames, doc) * 1000) / 1000;
const spanOf = (item: { seq_in: number; seq_out: number }): Span => [item.seq_in, item.seq_out];

function gaps(covered: Span[], end: number) {
  const found: Span[] = []; let reached = 0;
  for (const [from, to] of [...covered, [end, end] as Span].sort((a, b) => a[0] - b[0])) {
    if (from > reached && reached < end) found.push([reached, Math.min(from, end)]);
    reached = Math.max(reached, to);
  }
  return found;
}

function checkPicture(doc: EditDoc, warn: Warn) {
  const covered = [...doc.cuts.map(spanOf), ...slateSpans(doc).map(({ start, end }): Span => [start, end])];
  for (const [from, to] of gaps(covered, docEnd(doc))) {
    const length = seconds(to - from, doc);
    if (length >= BLANK_MIN_SEC) warn('blank_span', [from, to], { kind: 'sequence' }, `Is the ${length.toFixed(2)}s black gap intended? Extend a neighboring cut or fill it with a cut or slate.`);
  }
}

function checkSound(doc: EditDoc, warn: Warn) {
  const heard = [...doc.audio.clips.filter((clip) => !clip.muted), ...doc.cuts.filter((cut) => cut.audio !== null)].map(spanOf);
  for (const [from, to] of gaps(heard, docEnd(doc))) {
    const length = seconds(to - from, doc);
    if (length > SILENT_MAX_SEC) warn('film_silent', [from, to], { kind: 'sequence' }, `Is ${length.toFixed(1)}s without any sound intended? Add an audio clip or turn on the cut audio.`);
  }
}

const wordCount = (text: string) => text.replace(/\{[^}]*\}/g, '').replace(/\\[Nnh]/g, ' ').split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

function overrideTag(cue: TextCue, name: string, pattern: RegExp, startOnly: boolean) {
  const blocks = (cue.ass_overrides ?? []).filter((block) => !startOnly || block.at === 0);
  for (const tag of blocks.flatMap((block) => block.tags).reverse()) {
    const match = tag.name === name ? pattern.exec(Array.isArray(tag.value) ? `(${tag.value.join(',')})` : String(tag.value)) : null;
    if (match) return match.slice(1).map(Number);
  }
  return undefined;
}

const isDrawing = (cue: TextCue) => overrideTag(cue, 'p', /^([1-9]\d*)$/, true) !== undefined;

function fontSize(cue: TextCue, slot: TextSlot) {
  const base = overrideTag(cue, 'fs', /^(\d+(?:\.\d+)?)$/, true)?.[0] ?? cue.size ?? slot.size ?? ASS_DEFAULT_SIZE;
  const scales = cue.steps?.length ? cue.steps.map((step) => step.scale_y ?? 100) : [cue.scale_y ?? 100];
  return (base * Math.max(...scales)) / 100;
}

function anchorPoints(cue: TextCue, slot: TextSlot): Point[] {
  const stepped = (cue.steps ?? []).flatMap((step) => (step.pos ? [step.pos] : []));
  if (stepped.length) return stepped;
  const override = overrideTag(cue, 'pos', /^\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/, false) as Point | undefined;
  const single = override ?? cue.pos ?? slot.pos;
  return single ? [single] : [];
}

function checkTexts(doc: EditDoc, warn: Warn, hasFont?: (name: string) => boolean) {
  const { w, h } = doc.sequence;
  const unstyled = textSlot.parse({});
  const slots: Record<string, TextSlot> = { Default: unstyled, ...doc.text_slots };
  const floor = Math.round(SIZE_FLOOR_RATIO * Math.min(w, h));
  const outside = (value: number, side: number) => value < side * SAFE_INSET - SAFE_TOLERANCE_PX || value > side * (1 - SAFE_INSET) + SAFE_TOLERANCE_PX;
  const missing = new Map<string, { cue: TextCue; lang: string }>();
  for (const [lang, all] of Object.entries(doc.texts)) {
    const cues = all.filter((cue) => !isDrawing(cue));
    const lastEnd = Math.max(...cues.map((cue) => cue.seq_out));
    const occupied = new Map<string, { id: string; end: number }>();
    for (const cue of cues.sort((a, b) => a.seq_in - b.seq_in)) {
      const { slot } = resolveTextSlot(cue.slot, slots, unstyled, doc.sequence);
      const target = { kind: 'text' as const, id: cue.id, lang };
      if (hasFont) {
        const first = missing.get(slot.font);
        if (!hasFont(slot.font) && (!first || cue.seq_in < first.cue.seq_in)) missing.set(slot.font, { cue, lang });
      }
      const shown = seconds(cue.seq_out - cue.seq_in, doc);

      const words = wordCount(cue.text);
      const readable = words <= SHORT_LINE_WORDS ? SHORT_LINE_SEC : 0.75 * (0.5 + 0.3 * words);
      const needed = cue.seq_out === lastEnd ? Math.max(readable, LAST_LINE_SEC) : readable;
      if (needed - shown > READ_TOLERANCE_SEC) warn('line_unread', spanOf(cue), target, `Can this line be read in ${shown.toFixed(2)}s? Keep it up for ${needed.toFixed(2)}s or use fewer words.`);

      const size = fontSize(cue, slot);
      if (floor - size > SIZE_TOLERANCE_PX && shown >= SIZE_MIN_SHOWN_SEC) warn('text_below_floor', spanOf(cue), target, `Is ${Math.round(size * 10) / 10}px text readable here? Raise the size to ${floor}px or more.`);

      const points = anchorPoints(cue, slot);
      if (points.some(([x, y]) => outside(x, w) || outside(y, h))) warn('outside_safe_zone', spanOf(cue), target, 'Is this text meant to sit near the edge? Move its position inside the central 80% of the frame.');

      const place = JSON.stringify([cue.slot ?? 'caption', cue.layer ?? 0, points.length ? points : cue.alignment ?? null]);
      const earlier = occupied.get(place);
      if (earlier && cue.seq_in < earlier.end) warn('cue_overlap', [cue.seq_in, Math.min(cue.seq_out, earlier.end)], target, `Should this share one spot with cue ${earlier.id} at the same time? Shift its timing or move one of them.`);
      if (!earlier || cue.seq_out > earlier.end) occupied.set(place, { id: cue.id, end: cue.seq_out });
    }
  }
  for (const [font, { cue, lang }] of missing) {
    warn('font_missing', spanOf(cue), { kind: 'text', id: cue.id, lang }, `Is the font "${font}" available? Upload it to the project or add it to the library with library_add.`);
  }
}

export type CheckDocOptions = { hasFont?: (name: string) => boolean };

export function checkDoc(doc: EditDoc, { hasFont }: CheckDocOptions = {}): DocWarning[] {
  const warnings: DocWarning[] = [];
  const warn: Warn = (code, [from, to], target, message) => warnings.push({
    code, severity: 'warning', time: millis(from, doc), frame: from, end_time: millis(to, doc), end_frame: to, target, message,
  });
  checkPicture(doc, warn);
  checkSound(doc, warn);
  checkTexts(doc, warn, hasFont);
  return warnings.sort((a, b) => a.frame - b.frame);
}
