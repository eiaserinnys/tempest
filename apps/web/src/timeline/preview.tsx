import { useEffect, useRef, useState } from 'react';
import { proxyFrame, proxyFrameTime, sec } from '../doc/time';
import type { Cut, MediaDetail, Rational } from '../doc/types';
import { fpsValue, type Item } from './layout';

export type Source = { url: string | null; fps: Rational | null; still: string | null };
type Props = {
  items: Item[]; frame: number; playing: boolean; fps: Rational; sources: Map<string, Source>; lang: string; end: number;
  music: { url: string | null; startFrame: number; offset: number } | null;
  refreshDetail: (id: string) => Promise<MediaDetail | null>;
  onFrame: (frame: number) => void; onStop: () => void;
};
type Slot = { item: string; media: string; time: number; url: string };
type Display = { item: Item | null; still: string | null };

const sourceTime = (cut: Cut, frame: number, fps: Rational) => sec(cut.src_in_t) + ((frame - cut.seq_in) / fpsValue(fps)) * cut.speed;

export function Preview(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const stage = useRef<HTMLDivElement>(null);
  const videos = useRef<(HTMLVideoElement | null)[]>([]);
  const audio = useRef<HTMLAudioElement>(null);
  const slots = useRef<(Slot | null)[]>([null, null, null]);
  const active = useRef<number | null>(null);
  const attempts = useRef(new Set<string>());
  const failed = useRef(new Set<string>());
  const refreshing = useRef(new Set<string>());
  const retryFocus = useRef(false);
  const [display, setDisplay] = useState<Display>({ item: null, still: null });
  const displayKey = useRef('');
  const requested = useRef<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'error' | null>(null);
  const statusRef = useRef<typeof status>(null);
  const waitingSince = useRef<number | null>(null);
  const pausedTarget = useRef<string | null>(null);
  const clock = useRef({ frame: props.frame, time: 0, running: false, waiting: true, raf: 0, switchStarted: 0 });

  const setStatusOnce = (next: typeof status) => {
    if (statusRef.current !== next) { statusRef.current = next; setStatus(next); }
  };
  const pauseAll = () => { videos.current.forEach((video) => video?.pause()); audio.current?.pause(); };
  const show = (index: number | null, item: Item | null, still: string | null) => {
    active.current = index;
    videos.current.forEach((video, i) => video?.classList.toggle('on', i === index));
    const key = `${item?.id ?? ''}:${still ?? ''}`;
    if (displayKey.current !== key) { displayKey.current = key; setDisplay({ item, still }); }
  };
  const targetTime = (item: Extract<Item, { kind: 'cut' }>, frame: number, source: Source) => {
    const time = sourceTime(item.cut, frame, latest.current.fps);
    return source.fps ? proxyFrameTime(proxyFrame(time, source.fps), source.fps) : time;
  };
  const targetKey = (frame: number) => {
    const p = latest.current;
    const item = p.items.find((entry) => entry.start <= frame && frame < entry.end);
    if (item?.kind !== 'cut') return item?.id ?? '';
    const source = p.sources.get(item.cut.media);
    return `${item.id}:${item.cut.media}:${source ? targetTime(item, frame, source) : ''}`;
  };
  const prepare = (item: Extract<Item, { kind: 'cut' }>, frame: number, playing = false, protectedIndex: number | null = null) => {
    const source = latest.current.sources.get(item.cut.media);
    if (!source?.url) return null;
    const time = targetTime(item, frame, source);
    const tolerance = 0.5 / fpsValue(source.fps ?? latest.current.fps);
    const activeTolerance = playing ? 0.15 : tolerance;
    const keepPausedFrame = !playing && pausedTarget.current === targetKey(frame);
    let index = slots.current.findIndex((slot, i) => i !== protectedIndex && slot?.item === item.id && slot.media === item.cut.media &&
      (i === active.current ? keepPausedFrame || Math.abs((videos.current[i]?.currentTime ?? -10) - time) <= activeTolerance : Math.abs(slot.time - time) <= tolerance));
    if (index < 0) index = slots.current.findIndex((slot, i) => i !== active.current && i !== protectedIndex && slot?.media === item.cut.media);
    if (index < 0) index = slots.current.findIndex((slot, i) => i !== active.current && i !== protectedIndex && !slot);
    if (index < 0) index = slots.current.findIndex((_slot, i) => i !== active.current && i !== protectedIndex);
    const video = videos.current[index];
    if (!video) return null;
    const old = slots.current[index];
    const continuing = index === active.current && old?.item === item.id && (keepPausedFrame || Math.abs(video.currentTime - time) <= activeTolerance);
    if (!continuing && (!old || old.item !== item.id || old.media !== item.cut.media || Math.abs(old.time - time) > tolerance || Math.abs(video.currentTime - time) > tolerance)) {
      video.pause();
      slots.current[index] = { item: item.id, media: item.cut.media, time, url: source.url };
      if (!old || old.media !== item.cut.media || old.url !== source.url) video.src = source.url;
      if (Math.abs(video.currentTime - time) > tolerance) video.currentTime = time;
      video.playbackRate = item.cut.speed;
    }
    return index;
  };
  const preload = (item: Item | null) => {
    if (!item) return;
    const next = latest.current.items.find((other) => other.start >= item.end && other.kind === 'cut' && !latest.current.sources.get(other.cut.media)?.still);
    if (next?.kind === 'cut' && next.id !== item.id) {
      const current = slots.current.findIndex((slot) => slot?.item === item.id);
      prepare(next, next.start, false, current < 0 ? null : current);
    }
  };
  const retry = (media: string, index: number) => {
    if (refreshing.current.has(media)) return;
    if (attempts.current.has(media)) { failed.current.add(media); return; }
    attempts.current.add(media);
    refreshing.current.add(media);
    void latest.current.refreshDetail(media).then((detail) => {
      const slot = slots.current[index];
      const video = videos.current[index];
      if (!slot || slot.media !== media || !video || !detail?.views.proxy_url) { failed.current.add(media); return; }
      slot.url = detail.views.proxy_url;
      video.src = slot.url;
      video.load();
      if (slot.time) video.currentTime = slot.time;
    }, () => { failed.current.add(media); }).finally(() => { refreshing.current.delete(media); });
  };
  const onError = (index: number) => {
    const slot = slots.current[index];
    if (slot) retry(slot.media, index);
  };
  const sync = (frame: number, playing: boolean, now: number) => {
    const p = latest.current;
    const item = p.items.find((entry) => entry.start <= frame && frame < entry.end) ?? null;
    if ((item?.id ?? null) !== requested.current) {
      requested.current = item?.id ?? null;
      clock.current.switchStarted = now;
    }
    if (item?.kind !== 'cut') {
      waitingSince.current = null;
      videos.current.forEach((video) => video?.pause());
      show(null, item, null); setStatusOnce(null); preload(item); return true;
    }
    const source = p.sources.get(item.cut.media);
    if (source?.still) {
      waitingSince.current = null;
      videos.current.forEach((video) => video?.pause());
      show(null, item, source.still); setStatusOnce(null); preload(item); return true;
    }
    if (failed.current.has(item.cut.media)) {
      waitingSince.current = null;
      videos.current.forEach((video) => video?.pause());
      setStatusOnce('error'); preload(item); return true;
    }
    const index = prepare(item, frame, playing);
    const video = index === null ? null : videos.current[index];
    if (!video || video.readyState < 2 || video.seeking || refreshing.current.has(item.cut.media)) {
      if (!clock.current.waiting) clock.current.switchStarted = now;
      if (waitingSince.current === null) waitingSince.current = now;
      setStatusOnce(now - waitingSince.current >= 300 ? 'loading' : null);
      pauseAll(); preload(item); return false;
    }
    waitingSince.current = null;
    attempts.current.delete(item.cut.media);
    if (retryFocus.current) {
      stage.current?.closest('section')?.querySelector<HTMLButtonElement>('.transport button[aria-label="재생"], .transport button[aria-label="멈춤"]')?.focus();
      retryFocus.current = false;
    }
    if (active.current !== index || displayKey.current !== `${item.id}:`) {
      videos.current.forEach((other, i) => { if (i !== index) other?.pause(); });
      show(index, item, null);
      if (playing && stage.current) {
        const ms = Math.round(now - (clock.current.switchStarted || now));
        stage.current.dataset.switchMs = String(Math.max(ms, Number(stage.current.dataset.switchMs ?? 0)));
      }
    }
    setStatusOnce(null);
    if (playing && video.paused) void video.play().catch(() => undefined);
    if (!playing) video.pause();
    preload(item);
    return true;
  };

  useEffect(() => {
    let alive = true;
    const tick = (now: number) => {
      if (!alive) return;
      const p = latest.current;
      const c = clock.current;
      if (!p.playing) {
        if (c.running) { pauseAll(); pausedTarget.current = targetKey(p.frame); }
        else if (pausedTarget.current !== null && pausedTarget.current !== targetKey(p.frame)) pausedTarget.current = null;
        c.running = false; c.frame = p.frame; c.time = now;
        c.waiting = !sync(p.frame, false, now);
      } else {
        pausedTarget.current = null;
        if (!c.running) { c.running = true; c.frame = p.frame; c.time = now; c.switchStarted = now; c.waiting = true; }
        let frame = c.waiting ? c.frame : Math.floor(c.frame + (now - c.time) * fpsValue(p.fps) / 1000);
        const previous = p.items.find((item) => item.start <= c.frame && c.frame < item.end);
        if (previous && frame >= previous.end) frame = previous.end;
        if (frame >= p.end) { p.onFrame(p.end); p.onStop(); pauseAll(); c.running = false; }
        else {
          const ready = sync(frame, true, now);
          if (frame !== p.frame) p.onFrame(frame);
          if (!ready || c.waiting || frame !== c.frame && previous && frame === previous.end) { c.frame = frame; c.time = now; }
          if (ready && audio.current?.paused && p.music?.url && frame >= p.music.startFrame) {
            audio.current.currentTime = Math.max(0, (frame - p.music.startFrame) / fpsValue(p.fps) + p.music.offset);
            void audio.current.play().catch(() => undefined);
          }
          c.waiting = !ready;
        }
      }
      c.raf = requestAnimationFrame(tick);
    };
    clock.current.raf = requestAnimationFrame(tick);
    return () => { alive = false; cancelAnimationFrame(clock.current.raf); pauseAll(); };
  }, []);

  const item = props.items.find((entry) => entry.start <= props.frame && props.frame < entry.end) ?? null;
  const slate = display.item?.kind === 'slate' ? display.item.slate : null;
  const text = slate ? (slate.text[props.lang] || Object.values(slate.text).find(Boolean) || '') : '';
  const retryCurrent = () => {
    if (item?.kind !== 'cut') return;
    retryFocus.current = true;
    failed.current.delete(item.cut.media); attempts.current.delete(item.cut.media);
    const index = slots.current.findIndex((slot) => slot?.media === item.cut.media);
    if (index >= 0) retry(item.cut.media, index);
    waitingSince.current = null;
    setStatusOnce(null);
  };
  return (
    <div ref={stage} className="pv-stage" data-item={item?.id ?? ''} data-frame={props.frame}>
      {[0, 1, 2].map((index) => <video key={index} ref={(node) => { videos.current[index] = node; }} className="pv-video" muted playsInline preload="auto" onError={() => onError(index)} />)}
      {props.music?.url && <audio ref={audio} src={props.music.url} preload="auto" />}
      {slate && <div className="pv-slate"><span className="selectable">{text}</span></div>}
      {display.still && <img className="pv-still" src={display.still} alt="" />}
      {!display.item && status === null && <div className="pv-gap" />}
      {status === 'loading' && <div className="pv-feedback pv-loading" role="status"><span>불러오는 중</span></div>}
      {status === 'error' && <div className="pv-feedback"><span>이 컷을 불러오지 못했어요</span><button type="button" className="btn" onClick={retryCurrent}>다시 시도</button></div>}
    </div>
  );
}
