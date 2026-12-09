import { useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { hasSound, proxyFrame, proxyFrameTime, sec } from '../doc/time';
import type { Cut, EditDoc, MediaDetail, Rational } from '../doc/types';
import { WarnIcon } from '../icons';
import { fpsValue, layerAlpha, layerEdges, layersAhead, layersAt, type Item } from './layout';
import { cutGain } from './clip-sound';
import { audioLaneCuts, usePreviewAudio } from './preview-audio';
import { FullscreenButton } from './preview-fullscreen';
import { arrived, lagsBehindSound, loadStep, needsBuffering, videoReady, within } from './preview-seek';
import { assignSlots } from './preview-slots';

export type Source = { url: string | null; fps: Rational | null; still: string | null };
export type PreviewControls = { wakeVideos: () => void };
type Props = {
  ref: Ref<PreviewControls>;
  items: Item[]; frame: number; playing: boolean; fps: Rational; sources: Map<string, Source>; lang: string; end: number;
  audio: EditDoc['audio']; details: Map<string, MediaDetail>;
  refreshDetail: (id: string) => Promise<MediaDetail | null>;
  onFrame: (frame: number) => void; onStop: () => void;
  sequence?: { w: number; h: number }; children?: ReactNode;
};
type Slot = { item: string; media: string; time: number; url: string; loadingStarted: boolean };
type StillSlot = { item: string; media: string; url: string; ready: boolean; broken: boolean };
type CutItem = Extract<Item, { kind: 'cut' }>;
type Layer = { item: Item; still: boolean; index: number | null };
type Display = { slate: Extract<Item, { kind: 'slate' }> | null; depth: number; cuts: boolean; empty: boolean };

const VIDEOS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const AHEAD_VIDEOS = 6;
const STILLS = [0, 1, 2];
const LOOKAHEAD_SECONDS = 10;
const DRIFT_SECONDS = 0.15;

const sourceTime = (cut: Cut, frame: number, fps: Rational) => sec(cut.src_in_t) + ((frame - cut.seq_in) / fpsValue(fps)) * cut.speed;

export function Preview(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const stage = useRef<HTMLDivElement>(null);
  const videos = useRef<(HTMLVideoElement | null)[]>([]);
  const stills = useRef<(HTMLImageElement | null)[]>([]);
  const cuts = useMemo(() => audioLaneCuts(props.items, props.sources), [props.items, props.sources]);
  const audio = usePreviewAudio({ audio: props.audio, cuts, details: props.details, fps: props.fps, refreshDetail: props.refreshDetail });
  const gains = useRef<(GainNode | null)[]>(VIDEOS.map(() => null));
  const voiced = useRef<ReadonlySet<string>>(new Set());
  const slots = useRef<(Slot | null)[]>(VIDEOS.map(() => null));
  const stillSlots = useRef<(StillSlot | null)[]>(STILLS.map(() => null));
  const shownVideos = useRef(new Set<number>());
  const shownStills = useRef(new Set<number>());
  const attempts = useRef(new Set<string>());
  const failed = useRef(new Set<string>());
  const refreshing = useRef(new Set<string>());
  const refreshed = useRef(new Map<string, string>());
  const retryFocus = useRef(false);
  const [display, setDisplay] = useState<Display>({ slate: null, depth: 0, cuts: false, empty: true });
  const displayKey = useRef('');
  const requested = useRef('');
  const edges = useRef<{ items: Item[]; frames: number[] }>({ items: [], frames: [] });
  const [status, setStatus] = useState<'loading' | 'error' | null>(null);
  const statusRef = useRef<typeof status>(null);
  const waitingSince = useRef<number | null>(null);
  const pausedTarget = useRef<string | null>(null);
  const clock = useRef({ frame: props.frame, time: 0, running: false, waiting: true, raf: 0, switchStarted: 0 });

  const edgesOf = (items: Item[]) => {
    if (edges.current.items !== items) edges.current = { items, frames: layerEdges(items) };
    return edges.current.frames;
  };
  const setStatusOnce = (next: typeof status) => {
    if (statusRef.current !== next) { statusRef.current = next; setStatus(next); }
  };
  const pauseVideos = (except: Set<HTMLVideoElement> = new Set()) => {
    videos.current.forEach((video) => { if (video && !except.has(video)) video.pause(); });
  };
  const pauseAll = () => { pauseVideos(); audio.pause(); };
  useImperativeHandle(props.ref, () => ({
    wakeVideos: () => {
      const ctx = audio.wake();
      videos.current.forEach((video, index) => {
        if (!video) return;
        connectVideo(video, index, ctx);
        void video.play().catch(() => undefined);
        video.pause();
        const slot = slots.current[index];
        if (slot) slot.loadingStarted = false;
      });
    },
  }), []);
  const connectVideo = (video: HTMLVideoElement, index: number, ctx: AudioContext) => {
    if (gains.current[index]) return;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    ctx.createMediaElementSource(video).connect(gain);
    gain.connect(ctx.destination);
    gains.current[index] = gain;
    video.muted = false;
  };
  const silence = () => gains.current.forEach((gain) => { if (gain) gain.gain.value = 0; });
  const voice = (layers: Layer[], frame: number, audible: boolean) => {
    const levels = new Map<number, number>();
    const own = new Set<string>();
    for (const { item, still, index } of layers) {
      if (item.kind !== 'cut' || still || index === null || !gains.current[index] || !hasSound(latest.current.details.get(item.cut.media))) continue;
      levels.set(index, cutGain(item.cut));
      own.add(`cut:${item.cut.id}`);
    }
    gains.current.forEach((gain, index) => { if (gain) gain.gain.value = audible ? levels.get(index) ?? 0 : 0; });
    voiced.current = own;
  };
  const targetTime = (item: CutItem, frame: number, source: Source) => {
    const time = sourceTime(item.cut, frame, latest.current.fps);
    return source.fps ? proxyFrameTime(proxyFrame(time, source.fps), source.fps) : time;
  };
  const toleranceOf = (media: string) => 0.5 / fpsValue(latest.current.sources.get(media)?.fps ?? latest.current.fps);
  const targetKey = (frame: number) => layersAt(latest.current.items, frame).map((item) => {
    if (item.kind !== 'cut') return item.id;
    const source = latest.current.sources.get(item.cut.media);
    return `${item.id}:${item.cut.media}:${source ? targetTime(item, frame, source) : ''}`;
  }).join('|');
  const load = (index: number, item: CutItem, time: number, url: string, playing: boolean) => {
    const video = videos.current[index];
    if (!video) return;
    const old = slots.current[index];
    const tolerance = toleranceOf(item.cut.media);
    if (shownVideos.current.has(index) && old?.item === item.id) {
      const sounding = (gains.current[index]?.gain.value ?? 0) > 0;
      if (playing && !lagsBehindSound(video, time, sounding) && !arrived(video, time, tolerance, DRIFT_SECONDS)) video.currentTime = within(video, time);
    } else {
      const want = { item: item.id, media: item.cut.media, time, url };
      const step = loadStep(old, want, video, tolerance, playing && !video.paused ? DRIFT_SECONDS : tolerance);
      if (step !== 'keep') {
        const sameSource = old?.media === want.media && old.url === url;
        video.pause();
        slots.current[index] = { ...want, loadingStarted: step === 'again' && sameSource && old.loadingStarted };
        if (!sameSource) video.src = url;
        if (Math.abs(video.currentTime - within(video, time)) > tolerance) video.currentTime = within(video, time);
      }
    }
    video.playbackRate = item.cut.speed;
  };
  const loadStill = (index: number, item: string, media: string, url: string) => {
    const image = stills.current[index];
    if (!image) return;
    const slot: StillSlot = { item, media, url, ready: false, broken: false };
    stillSlots.current[index] = slot;
    image.src = url;
    void image.decode().then(() => {
      if (stillSlots.current[index] === slot) slot.ready = true;
    }, () => {
      if (stillSlots.current[index] !== slot) return;
      slot.broken = true;
      retry(media, index, true);
    });
  };
  const arrange = (frame: number, playing: boolean) => {
    const p = latest.current;
    const keepPausedFrame = !playing && pausedTarget.current === targetKey(frame);
    const wanted = layersAhead(p.items, edgesOf(p.items), frame, frame + LOOKAHEAD_SECONDS * fpsValue(p.fps)).flatMap(({ item, at, now }) => {
      if (item.kind !== 'cut' || failed.current.has(item.cut.media)) return [];
      const source = p.sources.get(item.cut.media);
      const url = source?.still ?? source?.url;
      return source && url ? [{ item: item.id, media: item.cut.media, time: source.still ? 0 : targetTime(item, at, source), shown: now, still: Boolean(source.still), url, cut: item }] : [];
    });
    const current = new Map<string, number>();
    const spans = new Map(p.items.map((item) => [item.id, item]));
    const placedAt = (slot: { item: string; media: string; time: number } | null) => slot && {
      item: slot.item, media: slot.media, time: slot.time, start: spans.get(slot.item)?.start ?? -Infinity, end: spans.get(slot.item)?.end ?? -Infinity,
    };
    const moving = wanted.filter((want) => !want.still).slice(0, AHEAD_VIDEOS);
    assignSlots(moving, slots.current.map(placedAt), shownVideos.current, (want, index) => {
      const video = videos.current[index];
      return playing || keepPausedFrame || Boolean(video && arrived(video, want.time, toleranceOf(want.media)));
    }, frame).forEach((index, order) => {
      if (index === null) return;
      const want = moving[order];
      load(index, want.cut, want.time, want.url, playing);
      if (want.shown) current.set(want.item, index);
    });
    const pictures = wanted.filter((want) => want.still);
    assignSlots(pictures, stillSlots.current.map((slot) => placedAt(slot && { item: slot.item, media: slot.media, time: 0 })), shownStills.current, () => true, frame).forEach((index, order) => {
      if (index === null) return;
      const want = pictures[order];
      const slot = stillSlots.current[index];
      if (slot?.media === want.media) slot.item = want.item;
      else loadStill(index, want.item, want.media, want.url);
      if (want.shown) current.set(want.item, index);
    });
    return current;
  };
  const place = (element: HTMLElement, cut: Cut, frame: number, depth: number) => {
    const placed = Boolean(latest.current.sequence) && !cut.layout;
    element.classList.toggle('placed', placed);
    element.style.zIndex = String(depth);
    element.style.opacity = placed ? String(layerAlpha(cut, frame)) : '';
    if (!placed) return;
    const { scale, pos } = cut.motion;
    element.style.setProperty('--layer-scale', String(scale));
    element.style.setProperty('--layer-x', String(pos[0]));
    element.style.setProperty('--layer-y', String(pos[1]));
  };
  const show = (layers: Layer[], frame: number) => {
    const nextVideos = new Set<number>();
    const nextStills = new Set<number>();
    let slate: Display['slate'] = null;
    let depth = 0;
    layers.forEach(({ item, still, index }, order) => {
      if (item.kind === 'slate') { slate = item; depth = order + 1; return; }
      const element = index === null ? null : (still ? stills : videos).current[index];
      if (index === null || !element) return;
      (still ? nextStills : nextVideos).add(index);
      place(element, item.cut, frame, order + 1);
    });
    shownVideos.current = nextVideos;
    shownStills.current = nextStills;
    videos.current.forEach((video, i) => { video?.classList.toggle('on', nextVideos.has(i)); if (!nextVideos.has(i)) video?.pause(); });
    stills.current.forEach((image, i) => image?.classList.toggle('on', nextStills.has(i)));
    const key = layers.map(({ item, index }) => `${item.id}:${index ?? ''}:${item.kind === 'slate' ? item.slate.rev : ''}`).join('|');
    if (displayKey.current === key) return false;
    displayKey.current = key;
    setDisplay({ slate, depth, cuts: nextVideos.size + nextStills.size > 0, empty: layers.length === 0 });
    return true;
  };
  const retry = (media: string, index: number, still = false) => {
    if (refreshing.current.has(media)) return;
    const reload = (target: number, url: string) => {
      if (still) {
        const slot = stillSlots.current[target];
        if (slot) loadStill(target, slot.item, media, url);
        return;
      }
      const slot = slots.current[target];
      const video = videos.current[target];
      if (!slot || !video) return;
      slot.url = url;
      slot.loadingStarted = false;
      video.src = url;
      video.load();
      if (slot.time) video.currentTime = within(video, slot.time);
    };
    const held = () => (still ? stillSlots : slots).current;
    if (attempts.current.has(media)) {
      const url = refreshed.current.get(media);
      if (url && held()[index]?.url !== url) reload(index, url);
      else failed.current.add(media);
      return;
    }
    attempts.current.add(media);
    refreshing.current.add(media);
    void latest.current.refreshDetail(media).then((detail) => {
      refreshing.current.delete(media);
      const url = still ? detail?.url : detail?.views.proxy_url;
      if (!url) { failed.current.add(media); return; }
      refreshed.current.set(media, url);
      held().forEach((slot, i) => {
        const broken = still ? stillSlots.current[i]?.broken : Boolean(videos.current[i]?.error);
        if (slot?.media === media && (i === index || broken)) reload(i, url);
      });
    }, () => { refreshing.current.delete(media); failed.current.add(media); });
  };
  const onError = (index: number) => {
    const slot = slots.current[index];
    if (slot) retry(slot.media, index);
  };
  const isReady = ({ item, still, index }: Layer, playing: boolean) => {
    if (item.kind !== 'cut') return true;
    if (index === null || refreshing.current.has(item.cut.media)) return false;
    if (still) return Boolean(stillSlots.current[index]?.ready);
    const video = videos.current[index];
    return Boolean(video && videoReady(video, playing, toleranceOf(item.cut.media)));
  };
  const sync = (frame: number, playing: boolean, now: number) => {
    const p = latest.current;
    const items = layersAt(p.items, frame);
    const wantedKey = items.map((item) => item.id).join('|');
    if (wantedKey !== requested.current) {
      requested.current = wantedKey;
      clock.current.switchStarted = now;
    }
    const assigned = arrange(frame, playing);
    if (items.some((item) => item.kind === 'cut' && failed.current.has(item.cut.media))) {
      waitingSince.current = null;
      silence();
      pauseVideos();
      setStatusOnce('error');
      return true;
    }
    const layers: Layer[] = items.map((item) => ({ item, still: item.kind === 'cut' && Boolean(p.sources.get(item.cut.media)?.still), index: assigned.get(item.id) ?? null }));
    const pending = layers.filter((layer) => !isReady(layer, playing));
    if (pending.length) {
      if (!clock.current.waiting) clock.current.switchStarted = now;
      if (waitingSince.current === null) waitingSince.current = now;
      setStatusOnce(now - waitingSince.current >= 300 ? 'loading' : null);
      const loading = new Set<HTMLVideoElement>();
      for (const { item, still, index } of pending) {
        if (still || index === null || item.kind !== 'cut') continue;
        const video = videos.current[index];
        const slot = slots.current[index];
        if (!video || !slot || !needsBuffering(video, playing, shownVideos.current.has(index)) || refreshing.current.has(item.cut.media)) continue;
        loading.add(video);
        if (!slot.loadingStarted) {
          slot.loadingStarted = true;
          void video.play().catch(() => undefined);
        }
      }
      silence();
      pauseVideos(loading);
      audio.pause();
      return false;
    }
    waitingSince.current = null;
    for (const item of items) if (item.kind === 'cut') attempts.current.delete(item.cut.media);
    if (retryFocus.current && items.length) {
      stage.current?.closest('section')?.querySelector<HTMLButtonElement>('.transport button[aria-label="재생"], .transport button[aria-label="멈춤"]')?.focus();
      retryFocus.current = false;
    }
    if (show(layers, frame) && playing && layers.length && stage.current) {
      const ms = Math.round(now - (clock.current.switchStarted || now));
      stage.current.dataset.switchMs = String(Math.max(ms, Number(stage.current.dataset.switchMs ?? 0)));
    }
    setStatusOnce(null);
    voice(layers, frame, playing);
    for (const index of shownVideos.current) {
      const video = videos.current[index];
      if (!video) continue;
      if (!playing) video.pause();
      else if (video.paused && !video.ended) void video.play().catch(() => undefined);
    }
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
        audio.sync(p.frame, false, voiced.current);
      } else {
        pausedTarget.current = null;
        if (!c.running) { c.running = true; c.frame = p.frame; c.time = now; c.switchStarted = now; c.waiting = true; }
        let frame = c.waiting ? c.frame : Math.floor(c.frame + (now - c.time) * fpsValue(p.fps) / 1000);
        const edge = edgesOf(p.items).find((value) => value > c.frame);
        if (edge !== undefined && frame >= edge) frame = edge;
        if (frame >= p.end) { p.onFrame(p.end); p.onStop(); pauseAll(); c.running = false; }
        else {
          const ready = sync(frame, true, now);
          if (frame !== p.frame) p.onFrame(frame);
          if (!ready || c.waiting || frame !== c.frame && frame === edge) { c.frame = frame; c.time = now; }
          audio.sync(frame, ready, voiced.current);
          c.waiting = !ready;
        }
      }
      c.raf = requestAnimationFrame(tick);
    };
    clock.current.raf = requestAnimationFrame(tick);
    return () => { alive = false; cancelAnimationFrame(clock.current.raf); pauseAll(); };
  }, []);

  const layers = layersAt(props.items, props.frame);
  const top = layers[layers.length - 1];
  const slate = display.slate?.slate ?? null;
  const text = slate ? (slate.text[props.lang] || Object.values(slate.text).find(Boolean) || '') : '';
  const retryCurrent = () => {
    for (const item of layers) {
      if (item.kind !== 'cut') continue;
      const media = item.cut.media;
      if (!failed.current.has(media)) continue;
      retryFocus.current = true;
      failed.current.delete(media); attempts.current.delete(media); refreshed.current.delete(media);
      const still = Boolean(props.sources.get(media)?.still);
      const index = (still ? stillSlots : slots).current.findIndex((slot) => slot?.media === media);
      if (index >= 0) retry(media, index, still);
    }
    waitingSince.current = null;
    setStatusOnce(null);
  };
  const composed = props.sequence ? { '--seq-ratio': props.sequence.w / props.sequence.h } as CSSProperties : undefined;
  return (
    <div ref={stage} className="pv-stage" data-item={top?.id ?? ''} data-frame={props.frame}>
      <div className={composed ? 'pv-layers composed' : 'pv-layers'} style={composed}>
        {composed && display.cuts && <div className="pv-frame" />}
        {VIDEOS.map((index) => <video key={index} ref={(node) => { videos.current[index] = node; }} className="pv-video" crossOrigin="anonymous" muted playsInline preload="auto" onError={() => onError(index)} />)}
        {slate && <div className="pv-slate" style={{ zIndex: display.depth }}><span className="selectable">{text}</span></div>}
        {STILLS.map((index) => <img key={index} ref={(node) => { stills.current[index] = node; }} className="pv-still" alt="" />)}
      </div>
      {audio.elements}
      {display.empty && status === null && <div className="pv-gap" />}
      {props.children}
      {status === 'loading' && <div className="pv-feedback pv-loading" role="status"><span className="badge">불러오는 중</span></div>}
      {status === 'error' && <div className="pv-feedback"><span className="badge"><WarnIcon />이 컷을 불러오지 못했어요</span><button type="button" className="btn" onClick={retryCurrent}>다시 시도</button></div>}
      <FullscreenButton stage={stage} />
    </div>
  );
}
