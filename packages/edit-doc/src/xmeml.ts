import type { EditDoc, Rational } from '@tempest/contracts';
import { audioTrackNames, videoTrackCount } from './tracks.js';
import { gridFrame } from './grid.js';
import { add, compare, docEnd, framesToTime, seconds, sub } from './time.js';
import { audioLevels, basicMotion, bool, cropEffect, el, fadeOpacity, indent, leaf, opacityEffect, rateEl, rateOf, timeRemap, transitionItem, type Rate } from './xmeml-xml.js';
import { panelPlacement, plainPlacement, sizeOf, type Size } from './xmeml-motion.js';
import { slateImages } from './xmeml-slates.js';
import { graphicEffect, graphicText } from './xmeml-graphic.js';
import { titleImages } from './xmeml-titles.js';
import type { FontMetrics } from './titles.js';

export type XmemlSource = {
  kind: string; name: string; duration: number | null; width: number | null; height: number | null;
  fps_num: number | null; fps_den: number | null; has_audio: boolean; sample_rate: number | null; audio_channels?: number | null;
};
export type XmemlPiece = { file: string; start: Rational; end: Rational; frames: number };
export type SourceRange = { in: Rational; out: Rational };
export type XmemlInput = { name: string; sources: Record<string, XmemlSource>; fonts?: Record<string, FontMetrics>; pieces?: Record<string, XmemlPiece[]> };

const TICKS_PER_SECOND = 254016000000n;
const SAMPLE_RATE = 48000;
type Media = { id: string; key: string; name: string; kind: 'video' | 'audio' | 'image' | 'graphic'; rate: Rate; duration: number; size: Size | null; sound: boolean; mono: boolean };
type Clip = { id: string; media: Media; name: string; enabled: boolean; start: number; end: number; in: number; out: number; ticksIn: bigint; ticksOut: bigint; filters: string[]; channel?: 1 | 2; group: number | null };
type Fade = { start: number; end: number; alignment: string };
type Lane = { type: 'video' | 'audio'; clips: Clip[]; fades: Fade[]; attrs: Record<string, string> };

const ticksOf = (value: Rational) => (BigInt(value.num) * TICKS_PER_SECOND * 2n + BigInt(value.den)) / (2n * BigInt(value.den));
const dbOf = (value: number | null | undefined) => value ?? 0;
const channelsOf = (media: Media) => (media.mono ? 1 : 2);

class Export {
  readonly fps: { num: number; den: number }; readonly rate: Rate; readonly size: Size; readonly end: number;
  private medias = new Map<string, Media>(); private clipCount = 0; private groupCount = 0;
  readonly ranges: Record<string, SourceRange[]> = {};
  readonly video: Lane[] = []; readonly audio: Lane[] = [];
  constructor(readonly doc: EditDoc, readonly input: XmemlInput) {
    this.fps = doc.sequence.fps; this.rate = rateOf(this.fps); this.size = { w: doc.sequence.w, h: doc.sequence.h }; this.end = docEnd(doc);
  }
  frames(time: Rational) { return Math.round(seconds(time) * (this.fps.num / this.fps.den)); }
  lane(type: Lane['type'], attrs: Record<string, string> = {}) {
    const lane: Lane = { type, clips: [], fades: [], attrs }; (type === 'video' ? this.video : this.audio).push(lane); return lane;
  }
  group() { this.groupCount += 1; return this.groupCount; }
  media(id: string): Media {
    const known = this.medias.get(id); if (known) return known;
    const source = this.input.sources[id];
    if (!source) throw new Error(`xmeml: media ${id} has no source info`);
    const kind = source.kind === 'audio' ? 'audio' : source.kind === 'image' ? 'image' : 'video';
    const own = source.fps_num && source.fps_den ? { num: source.fps_num, den: source.fps_den } : this.fps;
    const rate = kind === 'video' ? rateOf(own) : this.rate; const per = kind === 'video' ? own.num / own.den : this.fps.num / this.fps.den;
    const media: Media = { id: `file-${this.medias.size + 1}`, key: id, name: source.name, kind, rate, size: sizeOf(source), sound: source.has_audio && kind !== 'image', mono: source.audio_channels === 1,
      duration: kind === 'image' ? this.end : Math.round((source.duration ?? 0) * per) };
    if (this.input.pieces?.[id]) return media;
    this.medias.set(id, media); return media;
  }
  private piece(media: Media, srcIn: Rational): { media: Media; offset: Rational } {
    const pieces = this.input.pieces?.[media.key];
    if (!pieces) return { media, offset: { num: 0, den: 1 } };
    const index = pieces.findIndex((piece) => compare(piece.start, srcIn) <= 0 && compare(srcIn, piece.end) <= 0);
    if (index < 0) throw new Error(`xmeml: no cut file of ${media.key} holds ${srcIn.num}/${srcIn.den}`);
    const key = `${media.key}#${index}`; const piece = pieces[index];
    const known = this.medias.get(key) ?? { ...media, id: `file-${this.medias.size + 1}`, key, name: piece.file, duration: piece.frames };
    this.medias.set(key, known);
    return { media: known, offset: piece.start };
  }
  still(file: string, length: number): Media {
    const known = this.medias.get(file); if (known) return known;
    const media: Media = { id: `file-${this.medias.size + 1}`, key: file, name: file, kind: 'image', rate: this.rate, size: this.size, sound: false, mono: false, duration: length };
    this.medias.set(file, media); return media;
  }
  graphic(length: number): Media {
    const media: Media = { id: `file-${this.medias.size + 1}`, key: `graphic-${this.medias.size + 1}`, name: 'Graphic', kind: 'graphic', rate: this.rate, size: this.size, sound: false, mono: false, duration: length };
    this.medias.set(media.key, media); return media;
  }
  clip(source: Media, fields: { name?: string; enabled?: boolean; start: number; end: number; srcIn: Rational; srcOut?: Rational; speed: number; filters: string[]; channel?: 1 | 2; group?: number | null }): Clip {
    const length = fields.end - fields.start; const srcOut = fields.srcOut ?? add(fields.srcIn, framesToTime(length, this.fps, fields.speed));
    if (source.kind === 'video' && this.input.sources[source.key]) (this.ranges[source.key] ??= []).push({ in: fields.srcIn, out: srcOut });
    const { media, offset } = this.piece(source, fields.srcIn);
    const inFrame = this.frames(sub(fields.srcIn, offset));
    this.clipCount += 1;
    return { id: `clipitem-${this.clipCount}`, media, name: fields.name ?? source.name, enabled: fields.enabled ?? true, start: fields.start, end: fields.end,
      in: inFrame, out: inFrame + Math.round(length * fields.speed), ticksIn: ticksOf(sub(fields.srcIn, offset)),
      ticksOut: ticksOf(sub(srcOut, offset)), filters: fields.filters, channel: fields.channel, group: fields.group ?? null };
  }
}

function placed(placement: { scale: number; horiz: number; vert: number }) {
  return Math.abs(placement.scale - 100) < 0.005 && placement.horiz === 0 && placement.vert === 0 ? [] : [basicMotion(placement.scale, placement.horiz, placement.vert)];
}

function buildCuts(x: Export) {
  const { doc } = x; const count = videoTrackCount(doc);
  const base = new Map<number, number>();
  for (let track = 1; track <= count; track++) {
    base.set(track, x.video.length);
    const stacked = Math.max(0, ...doc.cuts.filter((cut) => (cut.track ?? 1) === track && cut.layout).map((cut) => cut.layout!.panels.length - 1));
    for (let level = 0; level <= stacked; level++) x.lane('video');
  }
  const soundLanes = new Map<number, [Lane, Lane]>();
  const sound = (track: number) => {
    if (!soundLanes.has(track)) soundLanes.set(track, stereoLanes(x));
    return soundLanes.get(track)!;
  };
  for (const cut of [...doc.cuts].sort((a, b) => a.seq_in - b.seq_in)) {
    const lane = base.get(cut.track ?? 1)!;
    const common = (speed: number) => [...(speed === 1 ? [] : [timeRemap(speed, 'video')]), ...(cut.opacity < 1 ? [opacityEffect(cut.opacity)] : [])];
    const group = cut.audio && x.input.sources[cut.media]?.has_audio ? x.group() : null;
    const main: Clip[] = [];
    if (cut.layout) {
      cut.layout.panels.forEach((panel, level) => {
        const media = x.media(panel.media ?? cut.media); const source = media.size;
        if (!source) throw new Error(`xmeml: media ${media.key} has no size for a layout panel`);
        const { placement, crop } = panelPlacement(x.size, source, panel);
        const speed = panel.speed ?? cut.speed;
        main.push(x.clip(media, { start: cut.seq_in, end: cut.seq_out, srcIn: panel.src_in_t ?? cut.src_in_t, speed, group: level === 0 ? group : null,
          filters: [...placed(placement), cropEffect(crop), ...common(speed)] }));
        x.video[lane + level].clips.push(main[level]);
      });
    } else {
      const media = x.media(cut.media);
      main.push(x.clip(media, { start: cut.seq_in, end: cut.seq_out, srcIn: cut.src_in_t, srcOut: cut.src_out_t, speed: cut.speed, group,
        filters: [...placed(plainPlacement(x.size, media.size, cut.motion)), ...common(cut.speed)] }));
      x.video[lane].clips.push(main[0]);
    }
    if (cut.dissolve_in) x.video[lane].fades.push({ start: cut.seq_in, end: cut.seq_in + cut.dissolve_in, alignment: 'start-black' });
    if (cut.dissolve_out) x.video[lane].fades.push({ start: cut.seq_out - cut.dissolve_out, end: cut.seq_out, alignment: 'end-black' });
    if (group !== null) {
      const media = x.media(cut.media); const filters = [audioLevels(cut.audio!.level_db), ...(cut.speed === 1 ? [] : [timeRemap(cut.speed, 'audio')])];
      sound(cut.track ?? 1).slice(0, channelsOf(media)).forEach((target, index) => target.clips.push(x.clip(media, { start: cut.seq_in, end: cut.seq_out, srcIn: cut.src_in_t, srcOut: cut.src_out_t, speed: cut.speed, filters, channel: (index + 1) as 1 | 2, group })));
    }
  }
  return soundLanes;
}

function stereoLanes(x: Export): [Lane, Lane] {
  const attr = (index: number) => ({ 'MZ.TrackTargeted': '1', currentExplodedTrackIndex: String(index), totalExplodedTrackCount: '2', premiereTrackType: 'Stereo' });
  return [x.lane('audio', attr(0)), x.lane('audio', attr(1))];
}

function buildAudio(x: Export) {
  const { doc } = x;
  for (const name of audioTrackNames(doc)) {
    const lanes = stereoLanes(x); const level = doc.audio.tracks[name]?.level_db ?? 0;
    const group = new Map<string, number>();
    for (const clip of doc.audio.clips.filter((item) => item.track === name).sort((a, b) => a.seq_in - b.seq_in)) {
      const media = x.media(clip.media); const grouped = x.group(); group.set(clip.id, grouped);
      const filters = [audioLevels(level + dbOf(clip.level_db)), ...(clip.atempo === 1 ? [] : [timeRemap(clip.atempo, 'audio')])];
      lanes.slice(0, channelsOf(media)).forEach((lane, index) => {
        lane.clips.push(x.clip(media, { start: clip.seq_in, end: clip.seq_out, srcIn: clip.src_in_t, speed: clip.atempo, filters, channel: (index + 1) as 1 | 2, group: grouped, enabled: !clip.muted }));
        if (clip.fade_in) lane.fades.push({ start: clip.seq_in, end: clip.seq_in + clip.fade_in, alignment: 'start' });
        if (clip.fade_out) lane.fades.push({ start: clip.seq_out - clip.fade_out, end: clip.seq_out, alignment: 'end' });
      });
    }
  }
}

function buildSlates(x: Export) {
  const lanes = new Map<string, Lane>();
  for (const image of slateImages(x.doc)) {
    if (!lanes.has(image.lang)) lanes.set(image.lang, x.lane('video'));
    const length = image.end - image.start; const text = image.text.replace(/\s*\n\s*/g, ' ');
    lanes.get(image.lang)!.clips.push(x.clip(x.still(image.file, length), { name: `슬레이트 ${image.lang}: ${text}`, enabled: image.primary, start: image.start, end: image.end, srcIn: { num: 0, den: 1 }, speed: 1, filters: [] }));
  }
}

function buildTitles(x: Export) {
  const images = titleImages(x.doc); const frames = (ms: number) => Math.round(ms * x.fps.num / (x.fps.den * 1000));
  const reference = new Map<string, Lane>(); const written = new Map<string, Lane>();
  const laneOf = (lanes: Map<string, Lane>, key: string) => lanes.get(key) ?? lanes.set(key, x.lane('video')).get(key)!;
  for (const image of images) {
    laneOf(reference, `${image.lang}/${image.lane}`).clips.push(x.clip(x.still(image.file, image.end - image.start),
      { name: `참고 ${image.lang}: ${image.name}`, enabled: false, start: image.start, end: image.end, srcIn: { num: 0, den: 1 }, speed: 1, filters: [] }));
  }
  for (const image of images) {
    const length = image.end - image.start; const fades = image.fadeIn > 0 || image.fadeOut > 0;
    const text = graphicText(x.doc, x.doc.texts[image.lang][image.cue], x.input.fonts);
    laneOf(written, `${image.lang}/${image.lane}`).clips.push(x.clip(x.graphic(length), { name: image.name, enabled: image.primary, start: image.start, end: image.end, srcIn: { num: 0, den: 1 }, speed: 1,
      filters: [graphicEffect(text, x.size), ...(fades ? [fadeOpacity(length, frames(image.fadeIn), frames(image.fadeOut))] : [])] }));
  }
}

const timecode = (rate: Rate) => el('timecode', null, rateEl(rate), leaf('string', rate.ntsc ? '00:00:00;00' : '00:00:00:00'), leaf('frame', 0), leaf('displayformat', rate.ntsc ? 'DF' : 'NDF'));
const pathurl = (name: string) => `media/${encodeURIComponent(name)}`;

function mediaDefinition(x: Export, media: Media) {
  if (media.kind === 'graphic') {
    return el('file', { id: media.id }, leaf('name', media.name), leaf('mediaSource', 'GraphicAndType'), rateEl(media.rate), timecode(media.rate),
      el('media', null, el('video', null, el('samplecharacteristics', null, rateEl(media.rate), leaf('width', x.size.w), leaf('height', x.size.h), leaf('anamorphic', 'FALSE'),
        leaf('pixelaspectratio', 'square'), leaf('fielddominance', 'none')))));
  }
  const picture = media.kind !== 'audio' && el('video', null, el('samplecharacteristics', null, rateEl(media.rate), leaf('width', media.size?.w ?? x.size.w), leaf('height', media.size?.h ?? x.size.h),
    leaf('anamorphic', 'FALSE'), leaf('pixelaspectratio', 'square'), leaf('fielddominance', 'none')));
  const audio = media.sound && el('audio', null, el('samplecharacteristics', null, leaf('depth', 16), leaf('samplerate', SAMPLE_RATE)), leaf('channelcount', channelsOf(media)));
  return el('file', { id: media.id }, leaf('name', media.name), leaf('pathurl', pathurl(media.name)), rateEl(media.rate), leaf('duration', media.duration), timecode(media.rate), el('media', null, picture, audio));
}

function beatMarkers(x: Export) {
  const grid = x.doc.markers.beat_grid; if (!grid) return [];
  const markers: string[] = [];
  for (let beat = 0, at = gridFrame(x.doc, beat); at < x.end; at = gridFrame(x.doc, ++beat)) {
    const label = `${Math.floor(beat / grid.bars) + 1}.${(beat % grid.bars) + 1}`;
    if (at >= 0) markers.push(el('marker', null, leaf('comment', ''), leaf('name', label), leaf('in', at), leaf('out', -1)));
  }
  return markers;
}

function serialize(x: Export, name: string) {
  const defined = new Set<string>(); const lanes = [...x.video, ...x.audio];
  for (const lane of lanes) lane.clips.sort((a, b) => a.start - b.start);
  const members = new Map<number, Clip[]>(); const place = new Map<string, { type: string; track: number; index: number }>();
  for (const type of ['video', 'audio'] as const) {
    lanes.filter((lane) => lane.type === type).forEach((lane, track) => lane.clips.forEach((clip, index) => {
      place.set(clip.id, { type, track: track + 1, index: index + 1 });
      if (clip.group !== null) members.set(clip.group, [...(members.get(clip.group) ?? []), clip]);
    }));
  }
  const links = (clip: Clip) => clip.group === null ? [] : members.get(clip.group)!.map((member) => el('link', null, leaf('linkclipref', member.id), leaf('mediatype', place.get(member.id)!.type),
    leaf('trackindex', place.get(member.id)!.track), leaf('clipindex', place.get(member.id)!.index)));
  const clipEl = (lane: Lane, clip: Clip) => {
    const file = defined.has(clip.media.id) ? el('file', { id: clip.media.id }) : (defined.add(clip.media.id), mediaDefinition(x, clip.media));
    return el('clipitem', lane.type === 'audio' ? { id: clip.id, premiereChannelType: clip.media.mono ? 'mono' : 'stereo' } : { id: clip.id },
      leaf('masterclipid', `masterclip-${clip.media.id.slice(5)}`), leaf('name', clip.name), leaf('enabled', bool(clip.enabled)), leaf('duration', clip.media.duration), rateEl(x.rate),
      leaf('start', clip.start), leaf('end', clip.end), leaf('in', clip.in), leaf('out', clip.out), leaf('pproTicksIn', clip.ticksIn.toString()), leaf('pproTicksOut', clip.ticksOut.toString()),
      lane.type === 'video' && [...(clip.media.kind === 'graphic' ? [leaf('alphatype', 'straight')] : []), leaf('pixelaspectratio', 'square'), leaf('anamorphic', 'FALSE')], file,
      clip.channel && el('sourcetrack', null, leaf('mediatype', 'audio'), leaf('trackindex', clip.channel)), clip.filters, links(clip));
  };
  const laneEl = (lane: Lane) => {
    const items = [...lane.fades.map((fade) => ({ start: fade.start, order: 0, xml: () => transitionItem(lane.type, fade.start, fade.end, fade.alignment, x.rate) })),
      ...lane.clips.map((clip) => ({ start: clip.start, order: 1, xml: () => clipEl(lane, clip) }))].sort((a, b) => a.start - b.start || a.order - b.order);
    return el('track', lane.attrs, items.map((item) => item.xml()), leaf('enabled', 'TRUE'), leaf('locked', 'FALSE'));
  };
  const picture = el('video', null, el('format', null, el('samplecharacteristics', null, rateEl(x.rate), leaf('width', x.size.w), leaf('height', x.size.h), leaf('anamorphic', 'FALSE'),
    leaf('pixelaspectratio', 'square'), leaf('fielddominance', 'none'), leaf('colordepth', 24))), x.video.map(laneEl));
  const outputs = el('outputs', null, [0, 1].map((index) => el('group', null, leaf('index', index + 1), leaf('numchannels', 1), leaf('downmix', 0), el('channel', null, leaf('index', index + 1)))));
  const sound = el('audio', null, leaf('numOutputChannels', 2), el('format', null, el('samplecharacteristics', null, leaf('depth', 16), leaf('samplerate', SAMPLE_RATE))), outputs, x.audio.map(laneEl));
  const sequence = el('sequence', { id: 'sequence-1' }, leaf('duration', x.end), rateEl(x.rate), leaf('name', name), el('media', null, picture, sound), timecode(x.rate), beatMarkers(x));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n${indent(el('xmeml', { version: '4' }, sequence))}\n`;
}

export function usedRanges(doc: EditDoc, sources: Record<string, XmemlSource>) {
  const x = new Export(doc, { name: '', sources });
  buildAudio(x); buildCuts(x);
  return x.ranges;
}

export function writeXmeml(doc: EditDoc, input: XmemlInput) {
  const x = new Export(doc, input);
  buildAudio(x); buildCuts(x); buildSlates(x); buildTitles(x);
  return serialize(x, input.name);
}
