import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Splitter } from '../ui/splitter';
import { api, ApiError, type DetectMode, type Me } from '../api';
import type { Catalog } from '../catalog';
import { readFailure } from '../doc/batch';
import { SceneStore } from '../doc/scene-store';
import { clock, fpsOf, probeOf, proxyFrame, proxyOf, rat, sec } from '../doc/time';
import type { MediaDetail, Notice, Scene } from '../doc/types';
import { useAsync, useProjectEvents, useStore, type ProjectEvent } from '../hooks';
import { BackIcon, PauseGlyph, PlayGlyph, SkipBackIcon, SkipNextIcon, SparkIcon } from '../icons';
import { isDetecting } from '../library/jobs';
import { followLink, libraryPath, useSearch } from '../router';
import { LoadError } from '../screens/projects';
import { Kbd, NoticeBar, Person } from '../ui/controls';
import { BoundaryStrip, joined } from './boundary';
import { BoundaryBar } from './boundary-bar';
import { ProxyPlayer, type PlayerHandle } from './player';
import { Redetect, type DetectState } from './redetect';
import { SceneList } from './scene-list';

const DETECT_FAILED: Notice = { kind: 'failed', text: '씬을 다시 나누지 못했어요' };

export function SourceSkeleton() {
  return (
    <main className="src-page" aria-busy="true" aria-label="불러오는 중">
      <div className="panel src-frame">
        <div className="src-top"><span className="skeleton line short" /></div>
        <div className="src-body"><div className="proxy-stage skeleton" /><div className="slist-wrap"><span className="skeleton line" /><span className="skeleton line" /></div></div>
        <div className="bstrip-scroll"><div className="bstrip skeleton" /></div>
      </div>
    </main>
  );
}

export function SourceScreen({ me, mediaId, catalog }: { me: Me; mediaId: string; catalog: Catalog }) {
  const detail = useAsync(() => Promise.all([api.mediaDetail(mediaId), api.mediaJobs(mediaId).catch(() => [])]), [mediaId]);
  if (detail.state.status === 'loading') return <SourceSkeleton />;
  if (detail.state.status === 'error') return <main className="src-page"><div className="panel src-frame"><LoadError message="소스를 불러오지 못했어요" onRetry={detail.retry} /></div></main>;
  const [media, jobs] = detail.state.value;
  return <Source me={me} media={media} detecting={isDetecting(jobs)} catalog={catalog} onReload={detail.reload} />;
}

function Source({ me, media, detecting, catalog, onReload }: { me: Me; media: MediaDetail; detecting: boolean; catalog: Catalog; onReload: () => void }) {
  const store = useMemo(() => new SceneStore(media.id, media.project_id), [media.id, media.project_id]);
  const state = useStore(store);
  const player = useRef<PlayerHandle>(null);
  const search = useSearch();
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [detect, setDetect] = useState<DetectState>(detecting ? 'running' : null);
  const [splitting, setSplitting] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const probe = probeOf(media.probe); const proxy = proxyOf(media.proxy);
  const fps = fpsOf(probe, proxy) ?? { num: 30, den: 1 };
  const frameSec = fps.den / fps.num;
  const duration = probe?.duration ?? (proxy ? proxy.frames * frameSec : 0);
  const canEdit = me.role !== 'worker';
  const scenes = state.scenes;
  const current = scenes.find((s) => sec(s.in_t) <= time + 1e-6 && time < sec(s.out_t) - 1e-6) ?? null;
  const index = current ? scenes.indexOf(current) : -1;
  const activeIndex = scenes.findIndex((s) => s.id === active);
  const activeLeft = joined(scenes, activeIndex, frameSec) ? scenes[activeIndex] : null;
  const category = catalog.status === 'ready' ? catalog.projects.find((p) => p.id === media.project_id)?.category_id : undefined;

  useEffect(() => { void store.load(); }, [store]);
  const wanted = search.get('scene');
  const jumped = useRef(false);
  useEffect(() => {
    const target = scenes.find((s) => s.id === wanted);
    if (target && !jumped.current) { jumped.current = true; window.setTimeout(() => player.current?.seekFrame(proxyFrame(sec(target.in_t), fps)), 0); }
  }, [scenes, wanted, fps]);

  const onTime = useCallback((t: number) => { setTime(t); setPlaying(player.current?.playing() ?? false); }, []);
  const seek = (seconds: number) => player.current?.seekFrame(proxyFrame(seconds, fps));
  const pick = (scene: Scene) => seek(sec(scene.in_t));
  const step = (delta: number) => player.current?.seekFrame(proxyFrame(time, fps) + delta);
  const frameTime = (frame: number) => rat(frame * fps.den, fps.num);
  const splitHere = () => { if (current && canEdit) void store.split(current.id, frameTime(proxyFrame(time, fps))); };
  const splitAt = (seconds: number) => { seek(seconds); void store.splitAt(frameTime(Math.round(seconds / frameSec))); };
  const merge = () => { if (current && index > 0 && canEdit) void store.mergeWithPrevious(current.id); };
  const activate = (left: Scene) => { setActive(left.id); seek(sec(left.out_t)); };
  const move = (left: Scene, right: Scene, seconds: number) => { setActive(left.id); void store.moveBoundary(left.id, right.id, frameTime(Math.round(seconds / frameSec))); };
  const nudge = async (left: Scene, right: Scene, frames: number) => {
    setActive(left.id);
    if (await store.nudgeBoundary(left.id, right.id, frames, fps) !== 'ok') return;
    const moved = store.state.scenes.find((s) => s.id === left.id);
    if (moved) seek(sec(moved.out_t));
  };

  const reload = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reload.current), []);
  const onEvent = useCallback((event: ProjectEvent) => {
    if (event.type === 'doc') void store.load();
    if (event.type !== 'job' || event.job.media_id !== media.id) return;
    const { kind, status } = event.job;
    if (kind === 'scene_detect' && (status === 'done' || status === 'failed')) {
      if (status === 'done') store.resetHistory(); else store.notify(DETECT_FAILED);
      void store.load().then(() => setDetect(null));
    }
    if ((kind === 'scene_detect' || kind === 'scene_clip') && status === 'done') {
      window.clearTimeout(reload.current);
      reload.current = window.setTimeout(() => { void store.load(); onReload(); }, 300);
    }
  }, [media.id, store, onReload]);
  useProjectEvents([media.project_id], onEvent);

  const runDetect = async (mode: DetectMode, force: boolean) => {
    try {
      const result = await api.sceneDetect(media.id, { force, mode });
      if (result.job) { setDetect('running'); return; }
      if (result.batch_id) store.recordBatch(result.batch_id);
      await store.load();
      setDetect(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && typeof error.body.scenes === 'number') { setDetect({ mode, edited: error.body.scenes }); return; }
      setDetect(null);
      store.notify(error instanceof ApiError && error.body.held ? readFailure(error).notice : DETECT_FAILED);
    }
  };

  const keys = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || target.closest('input, [role=menu]')) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z') {
      if (canEdit) { event.preventDefault(); void (event.shiftKey ? store.redo() : store.undo()); }
      return;
    }
    if (event.key === 'Escape' && splitting) { event.preventDefault(); setSplitting(false); return; }
    if (target.closest('[role=slider]') || (event.key === ' ' && target.closest('button, a') && !target.closest('.stage-sound'))) return;
    const map: Record<string, () => void> = {
      ArrowLeft: () => step(event.shiftKey ? -10 : -1), ArrowRight: () => step(event.shiftKey ? 10 : 1),
      ArrowUp: () => { const prev = scenes[Math.max(0, index - 1)]; if (prev) pick(prev); }, ArrowDown: () => { const next = scenes[index + 1]; if (next) pick(next); },
      s: splitHere, S: splitHere, m: merge, M: merge, ' ': () => player.current?.toggle(),
    };
    const action = map[event.key];
    if (action && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); action(); }
  };
  const keyRef = useRef(keys);
  keyRef.current = keys;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyRef.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  return (
    <main className="src-page">
      <div className="panel src-frame">
        <div className="src-top">
          <a className="btn ghost" href={libraryPath(category ? { scope: category } : {})} onClick={followLink}><BackIcon />소스 목록</a>
          <span className="vsep" />
          <h1 className="src-title ell selectable" title={media.name}>{media.name}</h1>
          <Person by={media.uploaded_by} />
          <span className="meta src-facts">{clock(duration, 2)}{probe?.width && <><span className="sep" aria-hidden="true" />{probe.width}×{probe.height}</>}<span className="sep" aria-hidden="true" />{(fps.num / fps.den).toFixed(2).replace(/\.00$/, '')}</span>
          <span className="badge">씬 {scenes.length}</span>
          <span className="sp" />
          {(canEdit || detect === 'running') && <Redetect state={detect} onRun={(mode, force) => void runDetect(mode, force)} onCancel={() => setDetect(null)} />}
          <NoticeBar notice={state.notice} onClose={store.dismiss} />
        </div>
        <div className="src-body">
          <div className="stack src-left">
            <ProxyPlayer ref={player} url={media.views.proxy_url} fps={fps} onTime={onTime} badge={proxy ? `프록시 ${proxy.height}p` : undefined} />
            <div className="transport">
              <button type="button" className="ibtn solid" aria-label="앞 씬" title="앞 씬" onClick={() => scenes[index - 1] && pick(scenes[index - 1])}><SkipBackIcon /></button>
              <button type="button" className="ibtn solid big" aria-label={playing ? '멈춤' : '재생'} title={playing ? '멈춤' : '재생'} onClick={() => player.current?.toggle()}>{playing ? <PauseGlyph /> : <PlayGlyph />}</button>
              <button type="button" className="ibtn solid" aria-label="다음 씬" title="다음 씬" onClick={() => scenes[index + 1] && pick(scenes[index + 1])}><SkipNextIcon /></button>
              <span className="tc">{clock(time, 2)}</span>
              <span className="meta ell">/ {clock(duration, 2)}{current && <><span className="sep" aria-hidden="true" />씬 {index + 1} {current.label ?? ''}</>}</span>
              <span className="sp" />
              <span className="meta keys"><Kbd>←</Kbd><Kbd>→</Kbd>1프레임<span className="sep" aria-hidden="true" /><Kbd>↑</Kbd><Kbd>↓</Kbd>씬 이동</span>
            </div>
          </div>
          <Splitter screen="source" name="right" label="원본 씬 목록 크기" target=".slist-wrap" neighbor=".src-left" variable="--split-right" edge="start" min={400} neighborMin={360} />
          <div className="slist-wrap" aria-label="씬 목록">
            <div className="section-label">씬 {scenes.length}</div>
            {state.status === 'loading' && <span className="skeleton line" />}
            {state.status === 'error' && <LoadError message="씬 목록을 불러오지 못했어요" onRetry={store.retry} />}
            {state.status === 'ready' && scenes.length === 0 && <div className="empty"><SparkIcon large /><span className="meta">{detect === 'running' ? '씬을 찾고 있어요' : '나뉜 씬이 없어요'}</span></div>}
            <SceneList scenes={scenes} views={media.views} selected={current?.id ?? null} canEdit={canEdit} onPick={pick} onLabel={async (scene, label, tags) => { if (await store.label(scene.id, label, tags) !== 'ok') throw new Error('not saved'); }} />
          </div>
        </div>
        <Splitter screen="source" name="bottom" label="원본 씬 경계 높이" target=".bstrip" anchor=".bbar" neighbor=".src-body" variable="--split-strip" axis="y" edge="start" min={64} neighborMin={240} />
        <BoundaryBar range={current ? [sec(current.in_t), sec(current.out_t)] : null} boundaryAt={activeLeft ? sec(activeLeft.out_t) : null} editable={canEdit}
          saving={state.saving} canUndo={state.canUndo} canRedo={state.canRedo} splitting={splitting} canSplit={current !== null} canMerge={index > 0}
          onNudge={(frames) => { if (activeLeft) void nudge(activeLeft, scenes[activeIndex + 1], frames); }}
          onUndo={() => void store.undo()} onRedo={() => void store.redo()} onToggleSplitting={() => setSplitting((on) => !on)} onSplit={splitHere} onMerge={merge} />
        <BoundaryStrip scenes={scenes} views={media.views} duration={duration} frameSec={frameSec} time={time} selected={current?.id ?? null}
          active={active} splitting={splitting} editable={canEdit} onSeek={seek} onSplit={splitAt} onActivate={activate} onMove={move}
          onNudge={(left, right, frames) => void nudge(left, right, frames)} onMerge={(at) => void store.mergeBoundary(at)} />
      </div>
    </main>
  );
}
