import { useCallback, useEffect, useImperativeHandle, useRef, useState, type PointerEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { LibraryItem } from '../api';
import { clock, fpsOf, probeOf, proxyOf, sec } from '../doc/time';
import type { MediaDetail, Scene } from '../doc/types';
import { PauseGlyph, PlayGlyph, SkipBackIcon, SkipNextIcon } from '../icons';
import { useRadioGroup } from '../screens/radio';
import { ProxyPlayer, type PlayerHandle } from '../source/player';
import { FullscreenButton } from './preview-fullscreen';

export type SourceView = 'timeline' | 'source';
export type SourcePick = { file: string; scene: string | null };
export type SourceMonitorHandle = { toggle: () => void; step: (frames: number) => void };
const VIEWS = ['timeline', 'source'] as const;

export function useSourceView() {
  const [view, setView] = useState<SourceView>('timeline');
  const [pick, setPick] = useState<SourcePick | null>(null);
  const show = useCallback((file: string) => { setPick({ file, scene: null }); setView('source'); }, []);
  const pickScene = useCallback((scene: string | null) => setPick((old) => (old ? { ...old, scene } : old)), []);
  const toTimeline = useCallback(() => setView('timeline'), []);
  const toSource = useCallback(() => setView((now) => (pick ? 'source' : now)), [pick]);
  const clear = useCallback(() => { setPick(null); setView('timeline'); }, []);
  return { view, pick, show, pickScene, toTimeline, toSource, clear };
}

export function ViewSeg({ view, canSource, onView }: { view: SourceView; canSource: boolean; onView: (view: SourceView) => void }) {
  const radio = useRadioGroup(VIEWS, view, (next) => { if (next === 'timeline' || canSource) onView(next); });
  return (
    <span className="seg" role="radiogroup" aria-label="가운데 보기">
      <button type="button" className={view === 'timeline' ? 'on' : undefined} {...radio('timeline')}>타임라인</button>
      <button type="button" className={view === 'source' ? 'on' : undefined} disabled={!canSource} {...radio('source')}>소스</button>
    </span>
  );
}

type KeyArgs = { monitor: SourceMonitorHandle | null; scenes: Scene[]; scene: string | null; onScene: (scene: string | null) => void; put: () => void; back: () => void };
const OWN_ARROWS = 'input, textarea, select, [role=radio], [role=separator], [role=slider]';

export function sourceKey(event: KeyboardEvent, a: KeyArgs) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement;
  const control = target.closest('button, a');
  const { key } = event;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (target.closest(OWN_ARROWS)) return;
    event.preventDefault();
    a.monitor?.step((key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 10 : 1));
  } else if (key === 'ArrowUp' || key === 'ArrowDown') {
    if (target.closest(OWN_ARROWS)) return;
    event.preventDefault();
    const tiles = [null, ...a.scenes.map((s) => s.id)];
    const next = tiles[Math.min(tiles.length - 1, Math.max(0, tiles.indexOf(a.scene) + (key === 'ArrowDown' ? 1 : -1)))];
    if (next !== a.scene) a.onScene(next);
  } else if (key === 'Enter') {
    if (control && !control.closest('.file-tile')) return;
    event.preventDefault();
    a.put();
  } else if (key === 'Escape') {
    event.preventDefault();
    a.back();
  }
}

type Props = {
  file: LibraryItem; detail: MediaDetail | undefined; scenes: Scene[]; picked: string | null; onPick: (scene: string | null) => void;
  refreshDetail: (id: string) => Promise<unknown>; onScene: (scene: string | null) => void; handle: Ref<SourceMonitorHandle>; clockSlot: HTMLElement | null;
};

export function SourceMonitor({ file, detail, scenes, picked, onPick, refreshDetail, onScene, handle, clockSlot }: Props) {
  const player = useRef<PlayerHandle>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [gaveUp, setGaveUp] = useState(false);
  const failures = useRef(0);
  const probe = probeOf(detail?.probe ?? file.probe);
  const proxy = proxyOf(detail?.proxy ?? file.proxy);
  const fps = fpsOf(probe, proxy) ?? { num: 30, den: 1 };
  const duration = probe?.duration ?? (proxy ? (proxy.frames * fps.den) / fps.num : 0);
  const scene = picked ? scenes.find((s) => s.id === picked) ?? null : null;
  const from = scene ? sec(scene.in_t) : 0;
  const until = scene ? sec(scene.out_t) : null;
  const current = scene ?? scenes.find((s) => sec(s.in_t) <= time + 1e-6 && time < sec(s.out_t) - 1e-6) ?? null;
  const index = current ? scenes.indexOf(current) : -1;
  const url = detail?.views.proxy_url ?? null;

  useEffect(() => { failures.current = 0; setGaveUp(false); }, [file.id]);
  useEffect(() => { onScene(picked === null ? current?.id ?? null : null); }, [picked, current?.id]);
  const onTime = useCallback((t: number) => { setTime(t); setPlaying(player.current?.playing() ?? false); }, []);
  const toggle = () => {
    if (!playing && until !== null && time >= until - 0.05) player.current?.seekTime(from);
    player.current?.toggle();
  };
  const step = (frames: number) => {
    const target = player.current;
    if (target) target.seekFrame(Math.min(Math.max(0, Math.round(duration * (fps.num / fps.den)) - 1), Math.max(0, target.frame() + frames)));
  };
  useImperativeHandle(handle, () => ({ toggle, step }));
  const onFail = () => {
    failures.current += 1;
    if (failures.current > 1) { setGaveUp(true); return; }
    void refreshDetail(file.id).then(() => setAttempt((n) => n + 1));
  };
  const retry = () => { failures.current = 0; setGaveUp(false); void refreshDetail(file.id).then(() => setAttempt((n) => n + 1)); };
  const seekTo = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    player.current?.seekTime(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * duration);
  };
  const at = (seconds: number) => `${(duration ? (seconds / duration) * 100 : 0).toFixed(3)}%`;
  return (
    <div ref={stage} className="src-mon">
      <ProxyPlayer key={`${file.id}:${attempt}`} ref={player} url={url} fps={fps} onTime={onTime} run={`${file.id}:${picked ?? ''}:${attempt}`} from={from} until={until}
        onFail={onFail} onReady={() => { failures.current = 0; }}
        fail={gaveUp ? <><span className="meta">재생하지 못했어요</span><button type="button" className="btn" onClick={retry}>다시 시도</button></> : undefined}>
        <FullscreenButton stage={stage} />
      </ProxyPlayer>
      {clockSlot && createPortal(<><span className="tc">{clock(time, 2)}</span><span className="meta">/ {clock(duration, 2)}</span></>, clockSlot)}
      <div className="src-seek" role="slider" aria-label="탐색" aria-valuemin={0} aria-valuemax={Math.round(duration * 100) / 100} aria-valuenow={Math.round(time * 100) / 100} aria-valuetext={clock(time, 2)}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); seekTo(event); }}
        onPointerMove={(event) => { if (event.buttons === 1) seekTo(event); }}>
        {scene && <i className="seek-range" style={{ left: at(from), width: at(sec(scene.out_t) - from) }} />}
        <i className="seek-fill" style={{ width: at(time) }} />
        {scenes.slice(1).map((s) => <i key={s.id} className="seek-tick" style={{ left: at(sec(s.in_t)) }} />)}
        <i className="seek-knob" style={{ left: at(time) }} />
      </div>
      <div className="transport">
        <span />
        <div className="playback-buttons">
          <button type="button" className="ibtn solid" aria-label="앞 씬" title="앞 씬" disabled={index < 1} onClick={() => scenes[index - 1] && onPick(scenes[index - 1].id)}><SkipBackIcon /></button>
          <button type="button" className="ibtn solid big" aria-label={playing ? '멈춤' : '재생'} title={playing ? '멈춤' : '재생'} onClick={toggle}>{playing ? <PauseGlyph /> : <PlayGlyph />}</button>
          <button type="button" className="ibtn solid" aria-label="다음 씬" title="다음 씬" disabled={index < 0 || index >= scenes.length - 1} onClick={() => scenes[index + 1] && onPick(scenes[index + 1].id)}><SkipNextIcon /></button>
        </div>
        <span className="meta ell">{current?.label ?? ''}</span>
      </div>
    </div>
  );
}
