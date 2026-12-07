import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { resolveTextSlot } from '../../../../packages/edit-doc/src/text-slot';
import type { Media } from '../api';
import type { EditDoc, TextCue, TextSlot } from '../doc/types';
import { useProjectFonts, type Face } from '../fonts/project-fonts';

const DEFAULT_SLOT: TextSlot = {
  font: 'Pretendard-Black', color: '#FFFFFF', anchor: 'center', line_gap: 14, anim_in: { type: 'none', dur: 0 }, anim_out: { type: 'none', dur: 0 },
  outline: { color: '#000000', width: 3 }, shadow: true, pill: null,
};
const ANCHOR_ALIGNMENT = { top: 8, center: 5, bottom: 2 } as const;
const PILL_BORDER = 8;

const rgba = (hex: string, alpha = 0) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(' ')} / ${(255 - alpha) / 255})`;

function slotOf(doc: EditDoc, cue: TextCue) {
  return resolveTextSlot(cue.slot, doc.text_slots as Record<string, TextSlot>, DEFAULT_SLOT, doc.sequence).slot;
}

function fadeDurations(cue: TextCue, slot: TextSlot, ms: (frames: number) => number) {
  if (cue.ass_overrides) {
    const fad = cue.ass_overrides.flatMap((block) => block.tags).find((tag) => tag.name === 'fad');
    return Array.isArray(fad?.value) ? fad.value as [number, number] : [0, 0];
  }
  const duration = (frames: number, fallback: number) => (frames ? Math.round(ms(frames)) : fallback);
  return [
    slot.anim_in.type !== 'none' ? duration(slot.anim_in.dur, slot.anim_in.type === 'pop' ? 80 : 120) : 0,
    slot.anim_out.type === 'fade' ? duration(slot.anim_out.dur, 180) : 0,
  ];
}

function fadeOpacity(doc: EditDoc, cue: TextCue, slot: TextSlot, frame: number) {
  const ms = (frames: number) => frames * doc.sequence.fps.den * 1000 / doc.sequence.fps.num;
  const [fadeIn, fadeOut] = fadeDurations(cue, slot, ms);
  return Math.min(1, fadeIn ? ms(frame - cue.seq_in) / fadeIn : 1, fadeOut ? ms(cue.seq_out - frame) / fadeOut : 1);
}

function Cue({ doc, cue, frame, faceOf }: { doc: EditDoc; cue: TextCue; frame: number; faceOf: (name: string) => Face }) {
  const { w, h } = doc.sequence;
  const slot = slotOf(doc, cue);
  const alignment = cue.alignment ?? slot.alignment ?? ANCHOR_ALIGNMENT[slot.anchor];
  const column = (alignment - 1) % 3;
  const row = Math.floor((alignment - 1) / 3);
  const margin = Math.max(0, Math.round((w - (slot.max_width ?? w)) / 2));
  const left = slot.margin_l ?? margin;
  const right = slot.margin_r ?? margin;
  const vertical = slot.margin_v ?? 0;
  const pos = cue.pos ?? slot.pos;
  const pillOffset = pos && slot.pill && !cue.ass_overrides ? ({ top: PILL_BORDER, center: 0, bottom: -PILL_BORDER } as const)[slot.anchor] : 0;
  const x = pos ? pos[0] : [left, left + (w - left - right) / 2, w - right][column];
  const y = pos ? pos[1] + pillOffset : [h - vertical, h / 2, vertical][row];
  const wrap = slot.max_width && !cue.ass_overrides ? 0 : doc.wrap_style ?? 2;
  const size = cue.size ?? slot.size ?? 80;
  const face = faceOf(slot.font);
  const { units_per_em: em, win_ascent: ascent, win_descent: descent } = face.metrics;
  const bold = slot.bold ?? -1;
  const outline = slot.pill ? PILL_BORDER : slot.outline?.width ?? 0;
  const outlineColor = rgba(slot.pill?.bg ?? slot.outline?.color ?? '#000000', slot.outline_alpha);
  const depth = slot.shadow_depth ?? (slot.shadow ? 2 : 0);
  const shadowColor = rgba(slot.back_color ?? '#000000', slot.back_alpha);
  const boxed = Boolean(slot.pill) || slot.border_style === 3;
  const block: CSSProperties = {
    left: x, top: y, transform: `translate(${-column * 50}%, ${(row - 2) * 50}%)`,
    textAlign: (['left', 'center', 'right'] as const)[column],
    whiteSpace: wrap === 2 ? 'pre' : 'pre-line', maxWidth: wrap === 2 ? undefined : w - left - right, textWrap: wrap === 1 || wrap === 2 ? undefined : 'balance',
    fontFamily: face.family ? `"${face.family}", var(--font)` : 'var(--font)',
    fontSize: size * em / (ascent + descent), lineHeight: `${size}px`,
    fontWeight: face.family ? (bold > 1 ? bold : bold ? 700 : 400) : 900,
    fontKerning: doc.kerning ? 'normal' : 'none',
    color: rgba(cue.color ?? slot.pill?.fg ?? slot.color, slot.primary_alpha),
    opacity: fadeOpacity(doc, cue, slot, frame),
    ...(!boxed && {
      WebkitTextStroke: outline ? `${outline * 2}px ${outlineColor}` : undefined,
      filter: depth ? `drop-shadow(${depth}px ${depth}px 0 ${shadowColor})` : undefined,
    }),
  };
  const box: CSSProperties | undefined = boxed ? {
    background: outlineColor,
    boxShadow: [`0 0 0 ${outline}px ${outlineColor}`, ...(depth ? [`${depth}px ${depth}px 0 ${outline}px ${shadowColor}`] : [])].join(', '),
  } : undefined;
  const gap = cue.ass_overrides || slot.line_gap <= 0 ? 0 : slot.line_gap;
  const lines = (className?: string, style?: CSSProperties) => cue.text.split('\n').map((line, index) => (
    <div key={index} style={{ marginTop: index ? gap : 0 }}><span className={className} style={style}>{line || ' '}</span></div>
  ));
  return (
    <div className={boxed ? 'pv-cue boxed' : 'pv-cue'} data-cue={cue.id} style={block}>
      {boxed ? <><div className="pv-cue-boxes" aria-hidden="true">{lines('pv-cue-line', box)}</div><div>{lines()}</div></> : lines('pv-cue-line')}
    </div>
  );
}

export function TextLayer({ doc, lang, frame, media }: { doc: EditDoc; lang: string; frame: number; media: Media[] }) {
  const layer = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const { w, h } = doc.sequence;
  useEffect(() => {
    const element = layer.current!;
    const observer = new ResizeObserver(() => setScale(Math.min(element.clientWidth / w, element.clientHeight / h)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [w, h]);
  const names = Object.values(doc.texts as Record<string, TextCue[]>).flat().map((cue) => slotOf(doc, cue).font);
  const faceOf = useProjectFonts(media, doc.project.id, names);
  const showing = ((doc.texts[lang] ?? []) as TextCue[])
    .filter((cue) => cue.text && cue.seq_in <= frame && frame < cue.seq_out)
    .sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
  return (
    <div ref={layer} className="pv-text">
      <div className="pv-text-canvas" style={{ width: w, height: h, transform: `translate(-50%, -50%) scale(${scale})` }}>
        {showing.map((cue) => <Cue key={cue.id} doc={doc} cue={cue} frame={frame} faceOf={faceOf} />)}
      </div>
    </div>
  );
}
