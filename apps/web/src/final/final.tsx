import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api, type RenderResult, type RenderSettingsView, type RenderView } from '../api';
import type { Catalog } from '../catalog';
import { kindView } from '../kinds';
import { clock } from '../doc/time';
import { formatBytes } from '../format';
import { useAsync } from '../hooks';
import { CheckIcon, PauseGlyph, PlayGlyph, RetryIcon, VideoIcon, WarnIcon } from '../icons';
import { finalPath, navigate, useSearch } from '../router';
import { LoadError } from '../screens/projects';
import { useRadioGroup } from '../screens/radio';
import { rateLabel } from '../screens/rates';
import { RenderLink } from '../screens/project-tabs';
import { CopyLink } from '../ui/copy-link';
import { Splitter } from '../ui/splitter';
import { dayLabel, leftLabel, spent, startFailure, startRender, useRenders, type Output, type PendingRender, type RenderRequest } from './data';
import { mbps, RenderSettingsDialog } from './render-settings';
import '../shorts/shorts.css';
import './final.css';

const LUFS_TOLERANCE = 0.5;
const STATUS = { done: ['ok', '완료'], running: ['warn', '렌더 중'], queued: ['warn', '기다림'], failed: ['err', '실패'] } as const;

export function FinalSkeleton() {
  return (
    <main className="final" aria-busy="true" aria-label="불러오는 중">
      <aside className="panel pane"><span className="skeleton line short" /><span className="orow-skel skeleton" /><span className="orow-skel skeleton" /></aside>
      <section className="panel pane player-pane"><div className="vplayer skeleton" /></section>
      <aside className="panel pane"><span className="skeleton line short" /><span className="skeleton line" /><span className="skeleton line" /></aside>
    </main>
  );
}

function SettingsLine({ settings: { w, h, fps, max_bitrate_kbps: cap } }: { settings: RenderSettingsView }) {
  return (
    <span className="meta orow-set">
      <span>{w}×{h}</span><span className="sep" aria-hidden="true" /><span>{rateLabel(fps)} fps</span>
      {cap !== null && <><span className="sep" aria-hidden="true" /><span>최대 {mbps(cap)}</span></>}
    </span>
  );
}

function PendingRow({ row }: { row: PendingRender }) {
  return (
    <div className="orow pending" aria-busy="true">
      <span className="stack g1 grow">
        <span className="ell orow-t">{row.lang}</span>
        <SettingsLine settings={row.settings} />
        <span className="bar" />
      </span>
      <span className="badge warn"><span className="dot" />거는 중</span>
    </div>
  );
}

function OutputRow({ render, lang, on, onPick }: { render: RenderView; lang: string; on: boolean; onPick: () => void }) {
  const [tone, word] = STATUS[render.status];
  const pct = Math.round(render.progress * 100);
  return (
    <button type="button" className={on ? 'orow on' : 'orow'} aria-pressed={on} onClick={onPick}>
      <span className="stack g1 grow">
        <span className="ell orow-t">{lang}<span className="sep" aria-hidden="true" />판 {render.version}</span>
        <SettingsLine settings={render.settings} />
        {render.status === 'done' && render.result && <span className="meta">{clock(render.result.duration, 2)}<span className="sep" aria-hidden="true" />{dayLabel(render.created_at)}</span>}
        {(render.status === 'running' || render.status === 'queued') && <><span className="bar"><i style={{ width: `${pct}%` }} /></span><span className="meta">{pct}%<span className="sep" aria-hidden="true" />{leftLabel(render)}</span></>}
        {render.status === 'failed' && <span className="meta selectable orow-err">{render.error ?? '렌더하지 못했어요'}</span>}
      </span>
      <span className={`badge ${tone}`}>{render.status === 'done' ? <CheckIcon /> : render.status === 'failed' ? <WarnIcon /> : <span className="dot" />}{word}</span>
    </button>
  );
}

function Player({ url }: { url: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState({ now: 0, total: 0, playing: false });
  const sync = () => { const v = video.current; if (v) setTime({ now: v.currentTime, total: Number.isFinite(v.duration) ? v.duration : 0, playing: !v.paused }); };
  return (
    <div className="vplayer">
      <video ref={video} className="final-video" src={url} playsInline preload="metadata" onTimeUpdate={sync} onLoadedMetadata={sync} onPlay={sync} onPause={sync} onEnded={sync} />
      <div className="pctl">
        <button type="button" className="ibtn solid" aria-label={time.playing ? '멈춤' : '재생'} title={time.playing ? '멈춤' : '재생'} onClick={() => { const v = video.current; if (v) { if (v.paused) void v.play(); else v.pause(); } }}>{time.playing ? <PauseGlyph /> : <PlayGlyph />}</button>
        <span className="bar grow" onClick={(e) => { const v = video.current; if (!v || !time.total) return; const r = e.currentTarget.getBoundingClientRect(); v.currentTime = ((e.clientX - r.left) / r.width) * time.total; }}><i style={{ width: `${time.total ? (time.now / time.total) * 100 : 0}%` }} /></span>
        <span className="meta tc-small">{clock(time.now, 2)} / {clock(time.total, 2)}</span>
      </div>
    </div>
  );
}

function Measures({ result: full, target }: { result: RenderResult; target: { lufs: number; tp: number } | null }) {
  const { result, url, expires_at } = full;
  const loudOk = target ? Math.abs(result.lufs - target.lufs) <= LUFS_TOLERANCE : null;
  const peakOk = target ? result.peak_dbtp <= target.tp : null;
  const verdict = (ok: boolean | null) => ok === null ? <span /> : <span className={ok ? 'badge ok' : 'badge warn'}>{ok ? <CheckIcon /> : <WarnIcon />}{ok ? '맞음' : '어긋남'}</span>;
  return (
    <>
      <div className="stack">
        <div className="mrow"><span className="k">길이</span><span className="v selectable">{clock(result.duration, 2)}<span className="meta">{result.frames}프레임 · {Math.round((result.fps_num / result.fps_den) * 100) / 100} fps</span></span><span /></div>
        <div className="mrow"><span className="k">음량</span><span className="v selectable">{result.lufs.toFixed(1)} LUFS{target && <span className="meta">목표 {target.lufs} ±{LUFS_TOLERANCE}</span>}</span>{verdict(loudOk)}</div>
        <div className="mrow"><span className="k">피크</span><span className="v selectable">{result.peak_dbtp.toFixed(1)} dBTP{target && <span className="meta">{target.tp} 이하</span>}</span>{verdict(peakOk)}</div>
        <div className="mrow"><span className="k">파일</span><span className="v selectable">{formatBytes(result.size)}<span className="meta">평균 {(result.size * 8 / result.duration / 1e6).toFixed(1)} Mbps</span><span className="meta">{spent(result.elapsed_sec)}</span></span><span /></div>
      </div>
      <div className="link-box stack">
        <span className="section-label">완성본 링크</span>
        <CopyLink url={url} />
        <div className="row"><span className="meta grow">{dayLabel(expires_at)}까지 열려요</span><a className="btn" href={url} download>받기</a></div>
      </div>
    </>
  );
}

type Props = { projectId: string; catalog: Catalog; onRetry: () => void };

export function FinalScreen({ projectId, catalog, onRetry }: Props) {
  const wantRender = useSearch().get('render') === '1';
  const { state, reload, retry } = useRenders(projectId);
  const doc = useAsync(() => api.doc(projectId), [projectId]);
  const [asking, setAsking] = useState<{ only?: string[]; recorded?: RenderSettingsView } | null>(null);
  const [starting, setStarting] = useState<{ busy: boolean; error: string | null; request?: RenderRequest; known?: string[] }>({ busy: false, error: null });
  const [picked, setPicked] = useState<string | null>(null);
  const begin = (request: RenderRequest) => {
    setStarting({ busy: true, error: null, request, known: state.renders.map((r) => r.job_id) });
    startRender(projectId, request).then(async (started) => { await reload(); setPicked(started.jobs[0]?.id ?? null); setStarting({ busy: false, error: null }); }, (error) => setStarting({ busy: false, error: startFailure(error), request }));
  };
  useEffect(() => { if (wantRender) { navigate(finalPath(projectId), true); setAsking({}); } }, [wantRender]);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) asked.current = true;
    else if (asked.current && document.activeElement === document.body) document.querySelector<HTMLElement>('.ptop .render-link')?.focus();
  }, [asking, starting.busy]);
  const pending = starting.busy ? starting.request!.rows.filter((row) => !state.renders.some((r) => r.output === row.output && !starting.known!.includes(r.job_id))) : [];
  const outputs = doc.state.status === 'ready' ? doc.state.value.doc.outputs as Output[] : [];
  const langOf = (name: string) => outputs.find((o) => o.name === name)?.lang ?? name;
  const latest = state.renders.filter((r, i, all) => all.findIndex((o) => o.output === r.output) === i);
  const past = state.renders.filter((r) => !latest.includes(r));
  const order = [...latest].sort((a, b) => (langOf(a.output) === 'KO' ? -1 : langOf(b.output) === 'KO' ? 1 : langOf(a.output).localeCompare(langOf(b.output))));
  const selected = state.renders.find((r) => r.job_id === picked) ?? order[0] ?? null;
  const langRadio = useRadioGroup(order.map((r) => r.job_id), selected?.job_id ?? '', setPicked);
  const target = doc.state.status === 'ready' ? doc.state.value.doc.audio.target : null;
  const done = selected?.status === 'done' ? selected.job_id : null;
  const full = useAsync(() => (done ? api.renderResult(done) : Promise.resolve(null)), [done]);
  const vertical = catalog.status === 'ready' && kindView(catalog.kinds, catalog.projects.find((item) => item.id === projectId)?.kind).vertical;
  const result = full.state.status === 'ready' && full.state.value ? full.state.value.result : selected?.result;
  const ratio = result?.w && result.h ? result.w / result.h : vertical ? 9 / 16 : 16 / 9;
  const playerStyle = { '--final-ratio': ratio } as CSSProperties;

  if (catalog.status === 'error') return <main className="final solo"><LoadError message="프로젝트 목록을 불러오지 못했어요" onRetry={onRetry} /></main>;
  if (state.status === 'error') return <main className="final solo"><LoadError message="렌더 목록을 불러오지 못했어요" onRetry={retry} /></main>;
  if (state.status === 'loading') return <FinalSkeleton />;
  return (
    <main className="final" aria-label="완성본">
      <aside className="panel pane" aria-label="출력">
        <h2 className="panel-title">출력</h2>
        {starting.error && <div className="load-error"><WarnIcon /><span className="grow">{starting.error}</span><button type="button" className="btn" onClick={() => begin(starting.request!)}><RetryIcon />다시 시도</button></div>}
        {!order.length && !starting.busy && <div className="dock-empty"><span className="t">아직 렌더한 적이 없어요</span><RenderLink projectId={projectId} /></div>}
        {(order.length > 0 || pending.length > 0) && <div className="olist current">{pending.map((row) => <PendingRow key={row.output} row={row} />)}{order.map((r) => <OutputRow key={r.job_id} render={r} lang={langOf(r.output)} on={r.job_id === selected?.job_id} onPick={() => setPicked(r.job_id)} />)}</div>}
        {past.length > 0 && <><span className="section-label">지난 판</span><div className="olist past">{past.map((r) => <OutputRow key={r.job_id} render={r} lang={langOf(r.output)} on={r.job_id === selected?.job_id} onPick={() => setPicked(r.job_id)} />)}</div></>}
      </aside>
      <Splitter screen="final" name="left" label="완성본 출력 크기" target="aside:first-child" neighbor=".player-pane" variable="--split-left" edge="end" min={300} neighborMin={360} />
      <section className="panel pane player-pane" aria-label="완성본 재생" style={playerStyle}>
        {order.length > 1 && (
          <span className="seg" role="radiogroup" aria-label="완성본 언어">
            {order.map((r) => <button key={r.job_id} type="button" className={r.job_id === selected?.job_id ? 'on' : undefined} {...langRadio(r.job_id)}>{langOf(r.output)}</button>)}
          </span>
        )}
        {done && full.state.status === 'ready' && full.state.value && <Player url={full.state.value.url} />}
        {done && full.state.status === 'loading' && <div className="vplayer skeleton" />}
        {done && full.state.status === 'error' && <LoadError message="완성본을 불러오지 못했어요" onRetry={full.retry} />}
        {selected && selected.status !== 'done' && (
          <div className="vplayer waiting">
            {selected.status === 'failed'
              ? <span className="stack fin-note"><WarnIcon /><span className="selectable">{selected.error ?? '렌더하지 못했어요'}</span><button type="button" className="btn" onClick={() => setAsking({ only: [selected.output], recorded: selected.settings })}><RetryIcon />다시 렌더</button></span>
              : <span className="stack fin-note"><VideoIcon /><span className="meta">{Math.round(selected.progress * 100)}%<span className="sep" aria-hidden="true" />{leftLabel(selected)}</span></span>}
          </div>
        )}
        {!selected && <div className="vplayer waiting"><VideoIcon large /></div>}
      </section>
      <Splitter screen="final" name="right" label="완성본 측정치 크기" target="aside[aria-label='측정치']" neighbor=".player-pane" variable="--split-right" edge="start" min={300} neighborMin={360} />
      <aside className="panel pane" aria-label="측정치">
        <h2 className="panel-title">{selected ? <>{langOf(selected.output)}<span className="sep" aria-hidden="true" />판 {selected.version}</> : '측정치'}</h2>
        {done && full.state.status === 'ready' && full.state.value && <Measures result={full.state.value} target={target} />}
        {done && full.state.status === 'loading' && <div className="stack"><span className="skeleton line" /><span className="skeleton line" /></div>}
      </aside>
      {asking && <RenderSettingsDialog doc={doc} only={asking.only} recorded={asking.recorded} onClose={() => setAsking(null)} onStart={(request) => { setAsking(null); begin(request); }} />}
    </main>
  );
}
