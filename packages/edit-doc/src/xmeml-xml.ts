export type Rate = { timebase: number; ntsc: boolean };
export type Param = { id: string; name: string; value: string | number | { horiz: number; vert: number }; min?: number; max?: number; keys?: { when: number; value: number }[] };

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\r': '&#13;' };
export const escapeXml = (value: string) => value.replace(/[&<>"'\r]/g, (char) => entities[char]);
export const fmt = (value: number) => String(Number(value.toFixed(6)));
export const rateOf = (fps: { num: number; den: number }): Rate => ({ timebase: Math.round(fps.num / fps.den), ntsc: fps.den === 1001 });
export const bool = (value: boolean) => (value ? 'TRUE' : 'FALSE');

export const leaf = (tag: string, value: string | number) => `<${tag}>${escapeXml(String(value))}</${tag}>`;
export function el(tag: string, attrs: Record<string, string> | null, ...children: (string | string[] | null | false | undefined)[]) {
  const open = `<${tag}${Object.entries(attrs ?? {}).map(([name, value]) => ` ${name}="${escapeXml(value)}"`).join('')}`;
  const body = children.flat().filter((child): child is string => typeof child === 'string' && child.length > 0);
  return body.length ? `${open}>\n${body.join('\n')}\n</${tag}>` : `${open}/>`;
}

export const rateEl = (rate: Rate) => el('rate', null, leaf('timebase', rate.timebase), leaf('ntsc', bool(rate.ntsc)));

export function indent(xml: string) {
  let depth = 0;
  return xml.split('\n').map((line) => {
    if (line.startsWith('</')) depth -= 1;
    const out = `${'  '.repeat(Math.max(0, depth))}${line}`;
    if (/^<[^/!?][^>]*[^/]>$/.test(line) && !line.includes('</')) depth += 1;
    return out;
  }).join('\n');
}

type EffectKind = 'motion' | 'audiolevels';
export function filter(name: string, effectid: string, kind: EffectKind, mediatype: 'video' | 'audio', params: Param[]) {
  const valueOf = (value: Param['value']) => (typeof value === 'object'
    ? el('value', null, leaf('horiz', fmt(value.horiz)), leaf('vert', fmt(value.vert)))
    : leaf('value', typeof value === 'number' ? fmt(value) : value));
  return el('filter', null, el('effect', null, leaf('name', name), leaf('effectid', effectid), leaf('effectcategory', kind), leaf('effecttype', kind), leaf('mediatype', mediatype),
    params.map((param) => el('parameter', { authoringApp: 'PremierePro' }, leaf('parameterid', param.id), leaf('name', param.name),
      param.min !== undefined && leaf('valuemin', fmt(param.min)), param.max !== undefined && leaf('valuemax', fmt(param.max)),
      param.keys ? param.keys.map((key) => el('keyframe', null, leaf('when', key.when), leaf('value', fmt(key.value)))) : valueOf(param.value)))));
}

export const basicMotion = (scalePercent: number, horiz: number, vert: number) => filter('Basic Motion', 'basic', 'motion', 'video', [
  { id: 'scale', name: 'Scale', value: scalePercent, min: 0, max: 1000 },
  { id: 'rotation', name: 'Rotation', value: 0, min: -8640, max: 8640 },
  { id: 'center', name: 'Center', value: { horiz, vert } },
]);
export const cropEffect = (box: { left: number; right: number; top: number; bottom: number }) => filter('Crop', 'crop', 'motion', 'video',
  (['left', 'right', 'top', 'bottom'] as const).map((side) => ({ id: side, name: side[0].toUpperCase() + side.slice(1), value: box[side], min: 0, max: 100 })));
export const opacityEffect = (opacity: number) => filter('Opacity', 'opacity', 'motion', 'video', [{ id: 'opacity', name: 'opacity', value: opacity * 100, min: 0, max: 100 }]);
export function fadeOpacity(length: number, fadeIn: number, fadeOut: number) {
  const inEnd = Math.min(fadeIn, length); const outStart = Math.max(inEnd, length - fadeOut);
  const keys = [...(inEnd > 0 ? [{ when: 0, value: 0 }] : []), { when: inEnd, value: 100 }, { when: outStart, value: 100 }, ...(outStart < length ? [{ when: length, value: 0 }] : [])];
  return filter('Opacity', 'opacity', 'motion', 'video', [{ id: 'opacity', name: 'opacity', value: 100, min: 0, max: 100, keys }]);
}
export const timeRemap = (speed: number, mediatype: 'video' | 'audio') => filter('Time Remap', 'timeremap', 'motion', mediatype, [
  { id: 'variablespeed', name: 'variablespeed', value: 0, min: 0, max: 1 },
  { id: 'speed', name: 'speed', value: speed * 100, min: -100000, max: 100000 },
  { id: 'reverse', name: 'reverse', value: 'FALSE' },
  { id: 'frameblending', name: 'frameblending', value: 'FALSE' },
]);
export const audioLevels = (db: number) => filter('Audio Levels', 'audiolevels', 'audiolevels', 'audio', [{ id: 'level', name: 'Level', value: 10 ** (db / 20), min: 0, max: 3.98109 }]);

export function transitionItem(mediatype: 'video' | 'audio', start: number, end: number, alignment: string, rate: Rate) {
  const effect = mediatype === 'video'
    ? [leaf('name', 'Cross Dissolve'), leaf('effectid', 'Cross Dissolve'), leaf('effectcategory', 'Dissolve'), leaf('effecttype', 'transition'), leaf('mediatype', 'video'),
      leaf('wipecode', 0), leaf('wipeaccuracy', 100), leaf('startratio', 0), leaf('endratio', 1), leaf('reverse', 'FALSE')]
    : [leaf('name', 'Cross Fade (0dB)'), leaf('effectid', 'KGAudioTransCrossFade0dB'), leaf('effectcategory', 'Crossfades'), leaf('effecttype', 'transition'), leaf('mediatype', 'audio'),
      leaf('startratio', 0), leaf('endratio', 1), leaf('reverse', 'FALSE')];
  return el('transitionitem', null, leaf('start', start), leaf('end', end), leaf('alignment', alignment), rateEl(rate), el('effect', null, effect));
}
