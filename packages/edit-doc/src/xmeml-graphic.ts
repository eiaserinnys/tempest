import { textSlot, type EditDoc, type TextCue } from '@tempest/contracts';
import { resolveTextSlot } from './text-slot.js';
import { BUNDLED_FALLBACK_FONT, LINE_SPACING, type FontMetrics } from './titles.js';
import { el, leaf } from './xmeml-xml.js';

export type GraphicText = {
  text: string; font: string; size: number; fill: number; align: 0 | 1 | 2; x: number; y: number;
  stroke: { color: number; width: number } | null; shadow: { color: number; opacity: number; offset: number } | null; back: { color: number; size: number } | null;
};

const SHADOW_FONT_MAP_HASH = 'c9b9aa2a-4b24-9c4a-ab2d-56b900000dd9';
const SOURCE_TEXT_HASH = 'c0272bff-4c78-dced-7d46-b45300003ba6';
const STATIC = '-91445760000000000';
const PILL_PADDING = 8;
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
const rgb = (color: string) => parseInt(color.slice(1, 7), 16);

export function encodeSourceText(json: unknown) {
  const text = JSON.stringify(json); const bytes = new Uint8Array(8 + text.length * 2);
  new DataView(bytes.buffer).setUint32(0, text.length * 2, true);
  for (let index = 0; index < text.length; index++) { const unit = text.charCodeAt(index); bytes[8 + index * 2] = unit & 0xff; bytes[9 + index * 2] = unit >> 8; }
  let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeSourceText(encoded: string) {
  const binary = atob(encoded.replace(/\s+/g, '')); let text = '';
  for (let index = 8; index + 1 < binary.length; index += 2) text += String.fromCharCode(binary.charCodeAt(index) | (binary.charCodeAt(index + 1) << 8));
  return JSON.parse(text);
}

const entry = (value: unknown) => ({ mParamValues: [[0, value]] });
const perCharacter = (count: number, value: unknown) => ({ mParamValues: Array.from({ length: count }, (_, index) => [index, value]) });

function sourceTextJson(g: GraphicText) {
  const text = g.text.replace(/\n/g, '\r'); const count = text.length;
  return {
    mShadowFontMapHash: SHADOW_FONT_MAP_HASH,
    mTextParam: {
      mAlignment: g.align, mBackFillColor: g.back?.color ?? 0, mBackFillOpacity: 100, mBackFillSize: g.back?.size ?? 0, mBackFillVisible: g.back !== null, mDefaultRun: [],
      mHeight: 0, mHindiDigits: false, mIndic: false, mIsMask: false, mIsMaskInverted: false, mIsVerticalText: false, mLeading: 0, mLigatures: false, mLineCapType: 0, mLineJoinType: 0,
      mMiterLimit: 2.5, mNumStrokes: 1, mRTL: false, mShadowAngle: 135, mShadowBlur: 0, mShadowColor: g.shadow?.color ?? 0, mShadowOffset: g.shadow?.offset ?? 7,
      mShadowOpacity: g.shadow?.opacity ?? 75, mShadowSize: 0, mShadowVisible: g.shadow !== null,
      mStyleSheet: {
        mAdditionalStrokeColor: [], mAdditionalStrokeVisible: [], mAdditionalStrokeWidth: [], mBaselineOption: entry(0), mBaselineShift: entry(0), mCapsOption: entry(0),
        mFauxBold: entry(false), mFauxItalic: entry(false), mFillColor: perCharacter(count, g.fill), mFillOverStroke: entry(true), mFillVisible: entry(true),
        mFontName: perCharacter(count, g.font), mFontSize: entry(g.size), mKerning: entry(0), mStrokeColor: perCharacter(count, g.stroke?.color ?? 0),
        mStrokeVisible: perCharacter(count, g.stroke !== null), mStrokeWidth: entry(g.stroke?.width ?? 1), mText: text, mTracking: entry(0), mTsumi: entry(0), mUnderline: entry(false),
      },
      mTabWidth: 400, mVerticalAlignment: 0, mWidth: 0,
    },
    mUseLegacyTextBox: false, mVersion: 1,
  };
}

type Row = { id: number; name: string; control?: number; lower?: string; upper?: string; value: string };
const held = (value: string) => `${STATIC},${value},0,0,0,0,0,0`;
const rows = (position: string): Row[] => [
  { id: 2, name: 'Transform', control: 11, lower: 'false', upper: 'false', value: held('false') },
  { id: 3, name: 'Position', value: `${STATIC},${position},0,0,0,0,0,0,5,4,0,0,0,0` },
  { id: 4, name: 'Scale', control: 2, lower: '0', upper: '4000', value: held('100.') },
  { id: 5, name: 'Horizontal Scale', control: 2, lower: '0', upper: '4000', value: held('100.') },
  { id: 6, name: ' ', control: 4, lower: 'false', upper: 'true', value: held('true') },
  { id: 7, name: 'Rotation', control: 3, lower: '-32768', upper: '32767', value: held('0.') },
  { id: 8, name: 'Opacity', control: 2, lower: '0', upper: '100', value: held('100.') },
  { id: 9, name: 'Anchor Point', value: `${STATIC},0:0,0,0,0,0,0,0,5,4,0,0,0,0` },
  { id: 10, name: '', control: 12, lower: 'false', upper: 'false', value: held('false') },
  { id: 11, name: ' ', control: 8, lower: '0', upper: '32768', value: held('0.') },
  { id: 12, name: ' ', control: 8, lower: '0', upper: '32768', value: held('0.') },
  { id: 13, name: 'start', control: 8, lower: '-100', upper: '1000000000', value: held('69.') },
  { id: 14, name: 'end', control: 8, lower: '-100', upper: '1000000000', value: held('69.') },
  ...[15, 16, 17, 18].map((id) => ({ id, name: ' ', control: 4, lower: 'false', upper: 'true', value: held('false') })),
  { id: 19, name: 'Parent Width', control: 2, lower: '0', upper: '20000', value: held('0.') },
  { id: 20, name: 'Parent Height', control: 2, lower: '0', upper: '20000', value: held('0.') },
  { id: 21, name: 'Parent Rotation', control: 3, lower: '-32768', upper: '32767', value: held('0.') },
];

export function graphicEffect(g: GraphicText, frame: { w: number; h: number }) {
  const attrs = { authoringApp: 'PremierePro' };
  const parameters = [
    el('parameter', attrs, leaf('parameterid', 1), leaf('name', 'Source Text'), leaf('hash', SOURCE_TEXT_HASH), leaf('value', encodeSourceText(sourceTextJson(g)))),
    ...rows(`${round(g.x / frame.w, 6)}:${round(g.y / frame.h, 6)}`).map((row) => el('parameter', attrs, leaf('parameterid', row.id), leaf('name', row.name), leaf('IsTimeVarying', 'false'),
      row.control !== undefined && [leaf('ParameterControlType', row.control), leaf('LowerBound', row.lower!), leaf('UpperBound', row.upper!)], leaf('value', row.value))),
  ];
  return el('filter', null, el('effect', null, leaf('name', g.text.replace(/\n/g, '\r')), leaf('effectid', 'GraphicAndType'), leaf('effectcategory', 'graphic'), leaf('effecttype', 'filter'),
    leaf('mediatype', 'video'), leaf('pproBypass', 'false'), parameters));
}

export function graphicText(doc: EditDoc, cue: TextCue, fonts: Record<string, FontMetrics> = {}): GraphicText {
  const unstyled = textSlot.parse({});
  const { slot } = resolveTextSlot(cue.slot, { Default: unstyled, ...doc.text_slots }, unstyled, doc.sequence);
  const { w, h } = doc.sequence;
  const metrics = fonts[slot.font] ?? BUNDLED_FALLBACK_FONT;
  const size = round((cue.size ?? slot.size ?? 80) * metrics.units_per_em / (metrics.win_ascent + metrics.win_descent));
  const ascent = size * metrics.win_ascent / metrics.units_per_em; const descent = size * metrics.win_descent / metrics.units_per_em;
  const alignment = cue.alignment ?? slot.alignment ?? ({ top: 8, center: 5, bottom: 2 } as const)[slot.anchor];
  const column = (alignment - 1) % 3; const row = Math.floor((alignment - 1) / 3);
  const margin = Math.max(0, Math.round((w - (slot.max_width ?? w)) / 2));
  const [left, right, vertical] = [slot.margin_l ?? margin, slot.margin_r ?? margin, slot.margin_v ?? 0];
  const at = cue.steps?.[0]?.pos ?? cue.pos ?? slot.pos;
  const x = at?.[0] ?? [left, w / 2 + (left - right) / 2, w - right][column];
  const y = at?.[1] ?? [h - vertical, h / 2, vertical][row];
  const lines = cue.text.split('\n').length; const gap = LINE_SPACING * size;
  const baselines = [y - descent - ((lines - 1) / 2) * gap, y - (descent - ascent) / 2, y + ascent + ((lines - 1) / 2) * gap][row];
  const pill = slot.pill;
  return {
    text: cue.text, font: slot.font, size, fill: rgb(cue.color ?? pill?.fg ?? slot.color), align: ([0, 2, 1] as const)[column], x, y: baselines,
    stroke: !pill && slot.outline && slot.outline.width > 0 ? { color: rgb(slot.outline.color), width: slot.outline.width * 2 } : null,
    shadow: !pill && (slot.shadow || slot.shadow_depth) ? { color: rgb(slot.back_color ?? '#000000'), opacity: Math.round(((255 - (slot.back_alpha ?? 0)) / 255) * 100), offset: slot.shadow_depth ?? 2 } : null,
    back: pill ? { color: rgb(pill.bg), size: PILL_PADDING } : null,
  };
}
