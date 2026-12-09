import { useEffect, useRef } from 'react';
import { hasSound, sec } from '../doc/time';
import type { AudioClip, Cut, EditDoc, MediaDetail, Rational } from '../doc/types';
import { cutClip, fadeAt, sourceSecondsAt } from './clip-sound';
import { layerEdges, layersAt, type Item } from './layout';

type Audio = EditDoc['audio'];
type Slot = { element: HTMLAudioElement; clip: AudioClip | null; url: string | null; gain: GainNode | null };
type Lane = { key: string; clips: AudioClip[]; level: number; mutes: Audio['mutes'] };
type Props = { audio: Audio; cuts: Cut[]; details: Map<string, MediaDetail>; fps: Rational; refreshDetail: (id: string) => Promise<MediaDetail | null> };

export const urlOf = (detail: MediaDetail | undefined | null) => detail?.kind === 'video' ? detail.views.proxy_url : detail?.views.audio_proxy_url ?? detail?.url ?? null;

export function audioLaneCuts(items: Item[], sources: Map<string, { url: string | null }>) {
  const edges = layerEdges(items);
  return items.flatMap((item) => {
    if (item.kind !== 'cut') return [];
    if (!sources.get(item.cut.media)?.url) return [item.cut];
    const frames = [item.start, ...edges.filter((edge) => edge > item.start && edge < item.end)];
    return frames.some((frame) => !layersAt(items, frame).some((layer) => layer.id === item.id)) ? [item.cut] : [];
  });
}

const laneOf = (key: string) => key.slice(0, key.lastIndexOf(':'));

function lanesOf({ audio, cuts, details }: Props): Lane[] {
  const tracks = [...new Set(audio.clips.map((clip) => clip.track))].map((track) => ({
    key: `track:${track}`, clips: audio.clips.filter((clip) => clip.track === track), level: audio.tracks[track]?.level_db ?? 0, mutes: audio.mutes.filter((mute) => mute.track === track),
  }));
  const sources = cuts.flatMap((cut): AudioClip[] => cut.audio && hasSound(details.get(cut.media)) ? [{
    id: `cut:${cut.id}`, rev: cut.rev, track: 'cuts', ...cutClip(cut, cut.audio.level_db),
  }] : []);
  return [...tracks, { key: 'cuts', clips: sources, level: 0, mutes: [] }].filter((lane) => lane.clips.length);
}

function poolSize(clips: AudioClip[]) {
  const edges = clips.flatMap((clip) => [{ frame: clip.seq_in, change: 1 }, { frame: clip.seq_out, change: -1 }]);
  edges.sort((a, b) => a.frame - b.frame || a.change - b.change);
  let active = 0; let max = 0;
  for (const edge of edges) { active += edge.change; max = Math.max(max, active); }
  return max + 1;
}

export function usePreviewAudio(props: Props) {
  const latest = useRef(props); latest.current = props;
  const slots = useRef(new Map<string, Slot>());
  const refs = useRef(new Map<string, (element: HTMLAudioElement | null) => void>());
  const context = useRef<AudioContext | null>(null);
  const attempted = useRef(new Set<string>());
  const failed = useRef(new Set<string>());
  const refreshing = useRef(new Set<string>());
  const lanes = lanesOf(props);

  const connect = (slot: Slot, ctx: AudioContext) => {
    if (slot.gain) return;
    const source = ctx.createMediaElementSource(slot.element);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain); gain.connect(ctx.destination); slot.gain = gain;
  };
  const pause = () => slots.current.forEach((slot) => slot.element.pause());
  const wake = () => {
    failed.current.forEach((id) => attempted.current.delete(id));
    failed.current.clear();
    const ctx = context.current ?? new AudioContext(); context.current = ctx;
    void ctx.resume();
    slots.current.forEach((slot) => {
      connect(slot, ctx);
      slot.gain!.gain.value = 0;
      if (slot.element.src) { void slot.element.play().catch(() => undefined); slot.element.pause(); }
    });
    return ctx;
  };
  const loaded = (key: string) => {
    const clip = slots.current.get(key)?.clip;
    if (clip) attempted.current.delete(clip.id);
  };
  const error = (key: string) => {
    const slot = slots.current.get(key); const clip = slot?.clip;
    if (!slot || !clip || refreshing.current.has(clip.id)) return;
    if (attempted.current.has(clip.id)) { failed.current.add(clip.id); slot.element.pause(); return; }
    attempted.current.add(clip.id); refreshing.current.add(clip.id);
    void latest.current.refreshDetail(clip.media).then((detail) => {
      refreshing.current.delete(clip.id);
      if (slot.clip?.id !== clip.id) return;
      const url = urlOf(detail);
      if (!url) { failed.current.add(clip.id); return; }
      slot.url = url; slot.element.src = url; slot.element.load();
    }, () => { refreshing.current.delete(clip.id); failed.current.add(clip.id); });
  };
  const sync = (frame: number, playing: boolean, voiced: ReadonlySet<string>) => {
    const p = latest.current;
    for (const lane of lanesOf(p)) {
      const clips = lane.clips.filter((clip) => !clip.muted && !failed.current.has(clip.id) && !voiced.has(clip.id)).sort((a, b) => a.seq_in - b.seq_in);
      const current = clips.filter((clip) => clip.seq_in <= frame && frame < clip.seq_out);
      const next = clips.find((clip) => clip.seq_in > frame);
      const wanted = next ? [...current, next] : current;
      const pool = [...slots.current.entries()].filter(([key]) => laneOf(key) === lane.key).map(([, slot]) => slot);
      for (const slot of pool) if (slot.clip && !wanted.some((clip) => clip.id === slot.clip!.id)) { slot.element.pause(); slot.clip = null; }
      for (const clip of wanted) {
        const slot = pool.find((item) => item.clip?.id === clip.id) ?? pool.find((item) => !item.clip);
        if (!slot) continue;
        const url = urlOf(p.details.get(clip.media));
        if (slot.clip?.id !== clip.id || slot.url !== url) {
          slot.element.pause(); slot.clip = clip; slot.url = url;
          if (url) { slot.element.src = url; slot.element.load(); slot.element.currentTime = Math.max(0, sec(clip.src_in_t)); }
        } else slot.clip = clip;
        const active = playing && current.some((item) => item.id === clip.id) && Boolean(url) && !refreshing.current.has(clip.id);
        const muted = lane.mutes.some((mute) => mute.from <= frame && frame < mute.to);
        const level = lane.level + (clip.level_db ?? 0);
        if (slot.gain) slot.gain.gain.value = muted ? 0 : Math.pow(10, level / 20) * fadeAt(clip, frame);
        if (!active) { slot.element.pause(); continue; }
        slot.element.playbackRate = clip.atempo;
        const time = sourceSecondsAt(clip, frame, p.fps);
        if (slot.element.paused || Math.abs(slot.element.currentTime - time) > 0.2) slot.element.currentTime = Math.max(0, time);
        if (slot.element.paused) void slot.element.play().catch(() => undefined);
      }
    }
  };
  useEffect(() => () => { pause(); void context.current?.close(); }, []);
  const elements = lanes.flatMap((lane) => Array.from({ length: poolSize(lane.clips) }, (_, index) => {
    const key = `${lane.key}:${index}`;
    if (!refs.current.has(key)) refs.current.set(key, (element) => {
      if (!element) { const slot = slots.current.get(key); slot?.element.pause(); slot?.gain?.disconnect(); slots.current.delete(key); return; }
      slots.current.set(key, { element, clip: null, url: null, gain: null });
      if (context.current) connect(slots.current.get(key)!, context.current);
    });
    return <audio key={key} crossOrigin="anonymous" preload="auto" ref={refs.current.get(key)} onLoadedData={() => loaded(key)} onError={() => error(key)} />;
  }));
  return { elements, sync, wake, pause };
}
