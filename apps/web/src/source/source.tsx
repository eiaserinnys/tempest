import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Splitter } from '../ui/splitter';
import { api, ApiError, type Me } from '../api';
import type { Catalog } from '../catalog';
import { SceneStore } from '../doc/scene-store';
import { clock, fpsOf, probeOf, proxyFrame, proxyOf, rat, sec } from '../doc/time';
import type { MediaDetail, Scene } from '../doc/types';
import { useAsync, useProjectEvents, useStore, type ProjectEvent } from '../hooks';
import { BackIcon, MergeIcon, PauseGlyph, PlayGlyph, RetryIcon, SkipBackIcon, SkipNextIcon, SparkIcon, SplitIcon } from '../icons';
import { isDetecting } from '../library/jobs';
import { followLink, libraryPath, useSearch } from '../router';
import { LoadError } from '../screens/projects';
import { Kbd, NoticeBar, Person } from '../ui/controls';
import { BoundaryStrip } from './boundary';
import { ProxyPlayer, type PlayerHandle } from './player';
import { SceneList } from './scene-list';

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
  const [detect, setDetect] = useState<{ ask: number } | 'running' | null>(detecting ? 'running' : null);
  const detectButton = useRef<HTMLButtonElement>(null);
  const askClosed = useRef(false);
  useEffect(() => { if (detect === null && askClosed.current) { askClosed.current = false; detectButton.current?.focus(); } }, [detect]);
  const probe = probeOf(media.probe); const proxy = proxyOf(media.proxy);
  const fps = fpsOf(probe, proxy) ?? { num: 30, den: 1 };
  const frameSec = fps.den / fps.num;
  const duration = probe?.duration ?? (proxy ? proxy.frames * frameSec : 0);
  const canEdit = me.role !== 'worker';
  const scenes = state.scenes;
  const current = scenes.find((s) => sec(s.in_t) <= time + 1e-6 && time < sec(s.out_t) - 1e-6) ?? null;
  const index = current ? scenes.indexOf(current) : -1;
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
  const splitHere = () => { if (current && canEdit) void store.split(current.id, rat(proxyFrame(time, fps) * fps.den, fps.num)); };
  const merge = () => { if (current && index > 0 && canEdit) void store.mergeWithPrevious(current.id); };

  const reload = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reload.current), []);
  const onEvent = useCallback((event: ProjectEvent) => {
    if (event.type !== 'job' || event.job.media_id !== media.id) return;
    if (event.job.kind === 'scene_detect' && event.job.status !== 'running' && event.job.status !== 'queued') void store.load().then(() => setDetect(null));
    if ((event.job.kind === 'scene_detect' || event.job.kind === 'scene_clip') && event.job.status === 'done') { window.clearTimeout(reload.current); reload.current = window.setTimeout(onReload, 300); }
  }, [media.id, store, onReload]);
  useProjectEvents([media.project_id], onEvent);

  const runDetect = async (force: boolean) => {
    try { await api.sceneDetect(media.id, force); setDetect('running'); }
    catch (error) { if (error instanceof ApiError && error.status === 409 && typeof error.body.scenes === 'number') setDetect({ ask: error.body.scenes }); }
  };

  const keys = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('input, [role=slider]') || (event.key === ' ' && target.closest('button, a') && !target.closest('.stage-sound'))) return;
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
          {canEdit && detect !== null && typeof detect === 'object' && <DetectAsk count={detect.ask} onConfirm={() => void runDetect(true)} onCancel={() => { askClosed.current = true; setDetect(null); }} />}
          {canEdit && detect === null && <button ref={detectButton} type="button" className="btn" onClick={() => void runDetect(false)}><RetryIcon />씬 다시 찾기</button>}
          {detect === 'running' && <span className="badge warn"><span className="dot" />씬 찾는 중</span>}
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
        <div className="bbar">
          <span className="section-label">씬 경계</span>
          {current && <span className="meta">{clock(sec(current.in_t), 2)} – {clock(sec(current.out_t), 2)}</span>}
          <span className="sp" />
          {canEdit && <button type="button" className="btn" disabled={!current || state.saving} onClick={splitHere}><SplitIcon />여기서 나누기<Kbd>S</Kbd></button>}
          {canEdit && <button type="button" className="btn" disabled={index <= 0 || state.saving} onClick={merge}><MergeIcon />앞 씬과 합치기<Kbd>M</Kbd></button>}
        </div>
        <BoundaryStrip scenes={scenes} views={media.views} duration={duration} frameSec={frameSec} time={time} selected={current?.id ?? null} onSeek={seek} disabled={!canEdit || state.saving}
          onMove={(left, right, at) => void store.moveBoundary(left.id, right.id, rat(Math.round(at / frameSec) * fps.den, fps.num))} />
      </div>
    </main>
  );
}

function DetectAsk({ count, onConfirm, onCancel }: { count: number; onConfirm: () => void; onCancel: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  return (
    <span className="ask row" role="group" aria-label="씬 다시 찾기 확인" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } }}>
      <span className="meta">고친 씬 {count}개가 바뀌어요</span>
      <button type="button" className="btn" onClick={onConfirm}>그래도 찾기</button>
      <button ref={cancel} type="button" className="btn ghost" onClick={onCancel}>취소</button>
    </span>
  );
}
