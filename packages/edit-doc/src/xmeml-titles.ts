import { textSlot, type EditDoc, type TextSlot } from '@tempest/contracts';
import { cueFade, writeAss } from './ass-write.js';
import { resolveTextSlot } from './text-slot.js';
import { activeFirst, activeLanguage, safeLanguage } from './xmeml-slates.js';

export type TitleImage = {
  lang: string; cue: number; file: string; name: string; start: number; end: number;
  lane: number; fadeIn: number; fadeOut: number; primary: boolean;
};

const none = { type: 'none', dur: 0 } as const;

function lanesOf(cues: { index: number; layer: number; start: number; end: number }[]) {
  const placed: { start: number; end: number; lane: number }[] = []; const lanes = new Map<number, number>();
  for (const cue of [...cues].sort((a, b) => a.layer - b.layer || a.start - b.start || a.index - b.index)) {
    const below = placed.filter((item) => item.start < cue.end && cue.start < item.end).map((item) => item.lane);
    const lane = below.length ? Math.max(...below) + 1 : 0;
    placed.push({ start: cue.start, end: cue.end, lane }); lanes.set(cue.index, lane);
  }
  return lanes;
}

export function titleImages(doc: EditDoc): TitleImage[] {
  const languages = Object.keys(doc.texts).filter((lang) => doc.texts[lang].some((cue) => cue.seq_out > cue.seq_in));
  const primary = activeLanguage(doc, languages);
  const width = Math.max(2, String(Math.max(0, ...languages.map((lang) => doc.texts[lang].length))).length);
  const unstyled = textSlot.parse({}); const slots: Record<string, TextSlot> = { Default: unstyled, ...doc.text_slots };
  return activeFirst(languages, primary).flatMap((lang) => {
    const cues = doc.texts[lang].map((cue, index) => ({ cue, index })).filter(({ cue }) => cue.seq_out > cue.seq_in);
    const lanes = lanesOf(cues.map(({ cue, index }) => ({ index, layer: cue.layer ?? 0, start: cue.seq_in, end: cue.seq_out })));
    return cues.map(({ cue, index }) => {
      const fade = cueFade(cue, resolveTextSlot(cue.slot, slots, unstyled, doc.sequence).slot, doc);
      const file = `title-${String(index + 1).padStart(width, '0')}-${safeLanguage(lang)}.png`;
      return { lang, cue: index, file, name: cue.text.split('\n')[0].trim() || file, start: cue.seq_in, end: cue.seq_out, lane: lanes.get(index)!, fadeIn: fade.in, fadeOut: fade.out, primary: lang === primary };
    });
  });
}

export function titleSheet(doc: EditDoc, images: TitleImage[]) {
  const lang = images[0].lang;
  const still = Object.fromEntries(Object.entries(doc.text_slots).map(([name, slot]) => [name, { ...slot, anim_in: none, anim_out: none }]));
  const cues = images.map((image, n) => {
    const cue = doc.texts[lang][image.cue];
    return {
      ...cue, seq_in: n, seq_out: n + 1,
      ...(cue.steps?.length ? { steps: [{ ...cue.steps[0], offset: 0 }] } : {}),
      ...(cue.ass_overrides ? { ass_overrides: cue.ass_overrides.map((block) => ({ ...block, tags: block.tags.filter((tag) => tag.name !== 'fad') })) } : {}),
    };
  });
  return writeAss({ ...doc, sequence: { ...doc.sequence, fps: { num: 1, den: 1 } }, slates: [], text_slots: still, texts: { [lang]: cues } }, lang);
}
