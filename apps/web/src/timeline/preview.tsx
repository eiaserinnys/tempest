import { useEffect, useRef } from 'react';
import { proxyFrame, proxyFrameTime, sec } from '../doc/time';
import type { Cut, Rational } from '../doc/types';
import { fpsValue, type Item } from './layout';

export type Source = { url: string | null; fps: Rational | null; still: string | null };
type Props = {
  items: Item[]; frame: number; playing: boolean; fps: Rational; sources: Map<string, Source>; lang: string; end: number;
  music: { url: string | null; startFrame: number; offset: number } | null;
  onFrame: (frame: number) => void; onStop: () => void;
};

const sourceTime = (cut: Cut, frame: number, fps: Rational) => sec(cut.src_in_t) + ((frame - cut.seq_in) / fpsValue(fps)) * cut.speed;

export function Preview({ items, frame, playing, fps, sources, lang, end, music, onFrame, onStop }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const videos = [useRef<HTMLVideoElement>(null), useRef<HTMLVideoElement>(null)];
  const audio = useRef<HTMLAudioElement>(null);
  const active = useRef(0);
  const shown = useRef<string | null>(null);
  const clock = useRef({ t0: 0, f0: 0, raf: 0 });
  const itemAt = (f: number) => items.find((item) => item.start <= f && f < item.end) ?? null;
  const current = itemAt(frame);

  const load = (video: HTMLVideoElement, cut: Cut, f: number) => {
    const source = sources.get(cut.media);
    if (!source?.url) return false;
    if (video.dataset.media !== cut.media) { video.src = source.url; video.dataset.media = cut.media; }
    const t = sourceTime(cut, f, fps);
    video.currentTime = source.fps ? proxyFrameTime(proxyFrame(t, source.fps), source.fps) : t;
    video.playbackRate = cut.speed;
    return true;
  };
  const show = (index: number | null) => {
    if (index !== null) active.current = index;
    videos.forEach((ref, i) => ref.current?.classList.toggle('on', i === index));
  };
  const preloadAfter = (item: Item) => {
    const next = items.find((other) => other.start >= item.end && other.kind === 'cut' && !sources.get(other.cut.media)?.still);
    const spare = videos[1 - active.current].current;
    if (next?.kind === 'cut' && spare) { load(spare, next.cut, next.start); spare.pause(); }
  };
  const enter = (item: Item | null, f: number, play: boolean) => {
    shown.current = item?.id ?? null;
    if (item?.kind !== 'cut' || sources.get(item.cut.media)?.still) { videos.forEach((ref) => ref.current?.pause()); show(null); return; }
    const spare = videos[1 - active.current].current;
    const reuse = spare && spare.dataset.media === item.cut.media && Math.abs(spare.currentTime - sourceTime(item.cut, f, fps)) < 0.25;
    const index = reuse ? 1 - active.current : active.current;
    const video = videos[index].current!;
    if (!reuse) load(video, item.cut, f);
    const started = performance.now();
    const ready = () => {
      const ms = Math.round(performance.now() - started);
      const node = stage.current;
      if (node && play) node.dataset.switchMs = String(Math.max(ms, Number(node.dataset.switchMs ?? 0)));
    };
    if (video.readyState >= 2) ready(); else video.addEventListener('canplay', ready, { once: true });
    show(index);
    if (play) void video.play().catch(() => undefined); else video.pause();
    videos[1 - index].current?.pause();
    if (play) preloadAfter(item);
  };

  useEffect(() => {
    if (playing) return;
    const item = itemAt(frame);
    if (item?.kind === 'cut' && !sources.get(item.cut.media)?.still) {
      if (shown.current !== item.id) enter(item, frame, false);
      else { const v = videos[active.current].current; if (v) load(v, item.cut, frame); }
    } else enter(item, frame, false);
  }, [frame, playing, items, sources]);

  useEffect(() => {
    if (!playing) { audio.current?.pause(); return; }
    clock.current = { t0: performance.now(), f0: frame, raf: 0 };
    enter(itemAt(frame), frame, true);
    if (music && audio.current && music.url) {
      audio.current.currentTime = Math.max(0, (frame - music.startFrame) / fpsValue(fps) + music.offset);
      if (frame >= music.startFrame) void audio.current.play().catch(() => undefined);
    }
    const tick = () => {
      const f = Math.floor(clock.current.f0 + ((performance.now() - clock.current.t0) / 1000) * fpsValue(fps));
      if (f >= end) { onFrame(end); onStop(); return; }
      const item = itemAt(f);
      if ((item?.id ?? null) !== shown.current) enter(item, f, true);
      onFrame(f);
      clock.current.raf = requestAnimationFrame(tick);
    };
    clock.current.raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(clock.current.raf);
  }, [playing]);

  const slate = current?.kind === 'slate' ? current.slate : null;
  const still = current?.kind === 'cut' ? sources.get(current.cut.media)?.still ?? null : null;
  const text = slate ? (slate.text[lang] || Object.values(slate.text).find(Boolean) || '') : '';
  return (
    <div ref={stage} className="pv-stage" data-item={current?.id ?? ''}>
      <video ref={videos[0]} className="pv-video" muted playsInline preload="auto" />
      <video ref={videos[1]} className="pv-video" muted playsInline preload="auto" />
      {music?.url && <audio ref={audio} src={music.url} preload="auto" />}
      {slate && <div className="pv-slate"><span className="selectable">{text}</span></div>}
      {still && <img className="pv-still" src={still} alt="" />}
      {!current && <div className="pv-gap" />}
    </div>
  );
}
