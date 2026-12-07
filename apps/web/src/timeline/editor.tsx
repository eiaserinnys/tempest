import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Splitter } from '../ui/splitter';
import { api, type Me, type Media } from '../api';
import type { Catalog } from '../catalog';
import { EditorStore } from '../doc/editor-store';
import { fpsOf, gridFrame, hasSound, probeOf, proxyOf, sec, timecode } from '../doc/time';
import type { Cell, Cut, Edit, MediaViews } from '../doc/types';
import { useProjectEvents, useStore, type ProjectEvent } from '../hooks';
import { CheckIcon, PauseGlyph, PlayGlyph, RedoIcon, SkipBackIcon, SkipNextIcon, UndoIcon, UploadIcon } from '../icons';
import { kindView, type KindView } from '../kinds';
import { changesScenes } from '../library/jobs';
import { followLink, projectPath } from '../router';
import { LoadError } from '../screens/projects';
import { useRadioGroup } from '../screens/radio';
import { NoticeBar } from '../ui/controls';
import { AudioInspector } from './audio-inspector';
import { BeatBar } from './beatbar';
import { CaptionInspector, useCaptionMode } from './caption-mode';
import { SHORT_CUT, SHORT_FILE, useBin } from './bin';
import { cutThumb, useEditorData } from './data';
import { FileDrawer, fileScenes } from './drawer';
import { useCellActions } from './cell-actions';
import { clampCell, neighborCell } from './cells';
import { CellInspector, CutInspector, EmptyInspector, SlateInspector } from './inspector';
import { pieceOfDrag } from './drag';
import { clampFrame, frameKey, useNudge, useSlip } from './keys';
import { clampZoom, fpsValue, Geometry, type Bar } from './layout';
import { SoundMenu, UndoConfirm } from './menus';
import { langsOf, type Cue } from '../shorts/local-ops';
import { addClip, choicePiece, dropPiece, insertPiece, leaveCell, moveClip, moveCut, onClip, onCut, onSlate, removeClip, removeItem, SHORT, songFrames, trimFree, trimSlot, updateClip, updateSlate, withSound, type Piece } from './ops';
import { Preview, type PreviewControls, type Source } from './preview';
import { SourceMonitor, sourceKey, ViewSeg, type SourceMonitorHandle } from './source-monitor';
import { SourcePanel } from './source-panel';
import { useTextEdits } from './text-edits';
import { TextLayer } from './text-layer';
import { useTrackMenu } from './track-menu';
import { Tracks, type TimelineHandle } from './tracks';
import { loadZoom, saveZoom, ZOOM_STEP } from './zoom';

type Props = { me: Me; projectId: string; catalog: Catalog; onRetry: () => void };
const HOLD = ['open', 'held'] as const;

export function EditorSkeleton() {
  return (
    <main className="ed" aria-busy="true" aria-label="불러오는 중">
      <div className="ed-bar"><span className="skeleton line short" /></div>
      <div className="ed-main"><aside className="panel drawer"><span className="skeleton line" /></aside><section className="panel pv"><div className="pv-stage skeleton" /></section><aside className="panel insp"><span className="skeleton line" /></aside></div>
      <section className="panel ed-tl"><div className="beatbar"><span className="skeleton line short" /></div><div className="tl skeleton" /></section>
    </main>
  );
}

export function EditorScreen({ me, projectId, catalog, onRetry }: Props) {
  const actor = me.email ?? me.actor ?? '';
  const store = useMemo(() => new EditorStore(projectId, actor), [projectId, actor]);
  const state = useStore(store);
  useEffect(() => { void store.load(); }, [store]);
  const ready = catalog.status === 'ready' ? catalog : null;
  const project = ready?.projects.find((p) => p.id === projectId);
  if (catalog.status === 'error') return <main className="ed solo"><LoadError message="프로젝트 목록을 불러오지 못했어요" onRetry={onRetry} /></main>;
  if (catalog.status === 'ready' && !project) return <main className="ed solo"><div className="empty"><span className="t">프로젝트를 찾을 수 없어요</span><a className="btn" href="/" onClick={followLink}>프로젝트 목록</a></div></main>;
  if (state.status === 'error') return <main className="ed solo"><LoadError message="타임라인을 불러오지 못했어요" onRetry={store.retry} /></main>;
  if (state.status === 'loading' || !state.doc || !ready || !project) return <EditorSkeleton />;
  return <Editor me={me} store={store} categoryId={project.category_id} kind={kindView(ready.kinds, project.kind)} />;
}

function Editor({ me, store, categoryId, kind }: { me: Me; store: EditorStore; categoryId: string; kind: KindView }) {
  const state = useStore(store);
  const nudge = useNudge(state.doc!, () => store.state.doc!, (cut, seqIn) => store.apply(onCut(cut.id, (now, latest) => {
    const target = { track: now.track ?? 1, slot: null, seqIn };
    return [moveCut(now, target), ...leaveCell(latest, now, { ...target, end: seqIn + now.seq_out - now.seq_in })];
  })), (clip, seqIn) => store.apply(onClip(clip.id, (now) => moveClip(now, seqIn))));
  const slips = useSlip(state.doc!.sequence.fps, async (edit) => { await nudge.flush(); return store.apply(edit); }, store.slipLimited);
  const text = useTextEdits(nudge.view, async (edit) => { await slips.settle(); await nudge.flush(); return store.apply(edit); });
  const doc = text.view;
  const [zoom, setZoomState] = useState(loadZoom);
  const [view, setView] = useState(0);
  const geo = useMemo(() => new Geometry(doc, zoom, view), [doc, zoom, view]);
  const timeline = useRef<TimelineHandle>(null);
  const setZoom = useCallback((next: number) => { const value = clampZoom(next); setZoomState(value); saveZoom(value); }, []);
  const { media, files, scenes, detecting, failed, details, reloadLists, reloadLibrary, refreshDetail } = useEditorData(doc.project.id, doc);
  const bin = useBin({ projectId: doc.project.id, files, cuts: doc.cuts, reloadLibrary });
  const monitor = useRef<SourceMonitorHandle>(null);
  const [clockSlot, setClockSlot] = useState<HTMLElement | null>(null);
  const inSource = bin.source.view === 'source' && bin.picked !== null;
  const [selected, setSelected] = useState<string | null>(null);
  const [frame, setFrame] = useState(() => new Geometry(doc).all[0]?.start ?? 0);
  const [playing, setPlaying] = useState(false);
  const preview = useRef<PreviewControls>(null);
  const [fit, setFit] = useState<number | null>(null);
  const [refocus, setRefocus] = useState<{ start: number; track: number | string } | null>(null);
  const [soundMenu, setSoundMenu] = useState<{ anchor: HTMLElement; track: string | null } | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState<string | null>(null);
  const search = useRef<HTMLDivElement>(null);
  const canEdit = me.role !== 'worker';
  const director = me.role === 'director';
  const fps = doc.sequence.fps;
  const langs = Object.keys(doc.texts).length ? Object.keys(doc.texts) : ['EN', 'KO'];
  const cueLangs = langsOf(doc).filter((lang) => doc.texts[lang]?.length);
  const [pickedLang, setPickedLang] = useState<string | null>(null);
  const previewLang = pickedLang && cueLangs.includes(pickedLang) ? pickedLang : cueLangs[0] ?? langs[0];
  const langRadio = useRadioGroup(cueLangs, previewLang, setPickedLang);
  const captionLangs = langsOf(doc);
  const captionLang = pickedLang && captionLangs.includes(pickedLang) ? pickedLang : cueLangs[0] ?? captionLangs[0];
  const captions = useCaptionMode({ doc, selected, inSource, lang: captionLang, onLang: setPickedLang, edit: text.edit, enter: () => { setSelected(null); bin.source.toTimeline(); } });

  const sceneById = useMemo(() => new Map((scenes ?? []).map((s) => [s.id, s])), [scenes]);
  const mediaById = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const views = useMemo(() => new Map<string, MediaViews>([...details].map(([id, d]) => [id, d.views])), [details]);
  const sources = useMemo(() => new Map<string, Source>([...details].map(([id, d]) => [id, { url: d.views.proxy_url, fps: fpsOf(probeOf(d.probe), proxyOf(d.proxy)), still: d.kind === 'image' ? d.url : null }])), [details]);
  const used = useMemo(() => new Map(doc.cuts.filter((c) => c.scene).map((c) => [c.scene!, (c.slot?.from_marker ?? -1) + 1])), [doc]);
  const thumbOf = (cut: Cut) => cutThumb(cut, details.get(cut.media), scenes ?? []);
  const nameOf = (id: string) => mediaById.get(id)?.name ?? details.get(id)?.name ?? id;
  const labelOf = (cut: Cut) => (cut.scene && sceneById.get(cut.scene)?.label) || nameOf(cut.media);
  const music = media.filter((m) => m.project_id === doc.project.id && m.kind === 'audio');
  const musicClips = doc.audio.clips.filter((clip) => doc.audio.tracks[clip.track]?.kind === 'music');
  const musicClip = [...(musicClips.length ? musicClips : doc.audio.clips)].sort((a, b) => (b.seq_out - b.seq_in) - (a.seq_out - a.seq_in))[0] ?? null;
  const resumeScrub = useRef(false);
  const item = geo.all.find((i) => i.id === selected) ?? null;
  const cellBox = item ? null : geo.cells.find((box) => box.id === selected && !box.bound) ?? null;
  const sound = item ? null : doc.audio.clips.find((clip) => clip.id === selected) ?? null;
  const anchor = useRef(selected);
  anchor.current = selected;
  const placing = useRef<Promise<unknown>>(Promise.resolve());

  const flushEdits = useCallback(async () => { const slipped = slips.settle(); await nudge.flush(); await text.settled(); await slipped; }, [slips.settle, nudge.flush, text.settled]);
  const apply = useCallback(async (edit: Edit, select?: string | null) => {
    await flushEdits();
    const outcome = await store.apply(edit);
    if (outcome === 'ok' && select !== undefined) setSelected(select);
    return outcome;
  }, [store, flushEdits]);
  const undo = async () => { await flushEdits(); await store.undoMine(); };
  const redo = async () => { await flushEdits(); await store.redo(); };
  const undoBatch = async (batch: string, confirm?: boolean) => { await flushEdits(); await store.undo(batch, confirm); };
  const durationOf = (media: string) => probeOf(details.get(media)?.probe ?? null)?.duration ?? null;
  const soundOf = (media: string) => hasSound(files?.find((f) => f.id === media) ?? details.get(media));
  const roomOf = (cut: Cut) => { const duration = durationOf(cut.media); return duration === null ? null : (duration - sec(cut.src_in_t)) * fpsValue(fps) / cut.speed; };
  const move = async (cut: Cut, target: Parameters<typeof moveCut>[1] & { end: number }) => { if (await apply(onCut(cut.id, (now, latest) => [moveCut(now, target), ...leaveCell(latest, now, target)])) === 'ok') setFocusId(cut.id); };
  const tellShort = (piece: Piece) => bin.tell(piece.scene ? SHORT_CUT : SHORT_FILE);
  const place = (piece: Piece, spot: Bar | Cell | null) => {
    const placed = withSound(dropPiece(geo, piece, spot, durationOf(piece.media)), soundOf(piece.media));
    if (placed === SHORT) tellShort(piece); else void apply(placed.ops, placed.id);
  };
  const insert = (piece: Piece) => {
    placing.current = placing.current.then(async () => {
      const now = new Geometry(store.state.doc!);
      const at = now.all.find((i) => i.id === anchor.current);
      const chosen = now.cells.find((box) => box.id === anchor.current && box.empty && !box.bound);
      const placed = withSound(chosen ? dropPiece(now, piece, chosen.cell, durationOf(piece.media)) : insertPiece(now, at?.kind === 'cut' ? at.cut : null, piece, durationOf(piece.media)), soundOf(piece.media));
      if (placed === SHORT) { tellShort(piece); return; }
      if (await apply(placed.ops, placed.id) === 'ok') anchor.current = placed.id;
    });
  };
  const slipBy = (frames: number) => { if (item?.kind === 'cut' && canEdit) slips.push(item.id, frames, durationOf(item.cut.media)); };
  const cellActions = useCellActions({
    geo, langs, apply, label: labelOf, room: roomOf, tellShort: () => bin.tell(SHORT_CUT), focusOn: setFocusId, focusNear: setRefocus,
    find: (seconds) => { setFit(seconds); search.current?.querySelector<HTMLInputElement>('input')?.focus(); },
  });
  const trackMenu = useTrackMenu({ doc, apply, onOpen: () => setSoundMenu(null) });
  const remove = async () => {
    if (!canEdit) return;
    if (cellBox) { await cellActions.remove(cellBox); return; }
    if (sound) { if (await apply(onClip(sound.id, removeClip), null) === 'ok') setRefocus({ start: sound.seq_in, track: sound.track }); return; }
    if (!item) return;
    const drop = item.kind === 'cut' ? onCut(item.id, (now) => removeItem('cut', now)) : onSlate(item.id, (now) => removeItem('slate', now));
    if (await apply(drop, null) === 'ok') setRefocus({ start: item.start, track: item.track });
  };
  useEffect(() => {
    if (refocus === null) return;
    const nearest = (lane: string) => [...document.querySelectorAll<HTMLElement>(`.tl-lane[data-track="${CSS.escape(lane)}"] button[data-start]`)]
      .sort((a, b) => Math.abs(Number(a.dataset.start) - refocus.start) - Math.abs(Number(b.dataset.start) - refocus.start))[0];
    if (typeof refocus.track === 'string') {
      (nearest(refocus.track) ?? document.querySelector<HTMLElement>(`.tl-head[data-track="${CSS.escape(refocus.track)}"] button`))?.focus();
    } else {
      for (let track = refocus.track; track >= 1; track -= 1) {
        const target = nearest(`V${track}`);
        if (target) { target.focus(); break; }
      }
    }
    setRefocus(null);
  }, [refocus, geo]);
  useEffect(() => {
    if (focusId === null) return;
    document.querySelector<HTMLElement>(`[data-cut="${focusId}"] .clip-body, [data-cell="${focusId}"] .cell-body, [data-clip="${focusId}"]`)?.focus();
    setFocusId(null);
  }, [focusId, geo]);
  const slide = async (clip: Parameters<typeof moveClip>[0], seqIn: number) => { if (await apply(onClip(clip.id, (now) => moveClip(now, seqIn))) === 'ok') setFocusId(clip.id); };
  const setGrid = (args: Record<string, unknown>) => void apply([{ op: 'marker.set_beat_grid', args }]);

  const analyze = async (target: Media | string) => {
    const id = typeof target === 'string' ? target : target.id;
    setAnalyzing(id);
    try {
      const result = await api.analyzeMusic(id);
      if (result.result) { setAnalyzing(null); await store.apply([{ op: 'marker.set_beat_grid', args: { source: id } }]); }
    } catch { setAnalyzing(null); }
  };
  const framesOf = (file: Media) => songFrames(probeOf(file.probe)?.duration ?? 0, fps);
  const pickMusic = async (m: Media) => {
    if (await apply(addClip('music', m.id, 0, framesOf(m)).ops) === 'ok') await analyze(m);
  };
  const closeSounds = () => { soundMenu?.anchor.focus({ preventScroll: true }); setSoundMenu(null); };
  const openSounds = (track: string | null, anchor: HTMLElement) => setSoundMenu((open) => (open?.anchor === anchor ? null : { track, anchor }));
  const pickSound = async (file: Media) => {
    const track = soundMenu!.track;
    closeSounds();
    if (track !== null) {
      const added = addClip(track, file.id, frame, framesOf(file));
      showTimeline();
      await apply(added.ops, added.id);
    } else if (musicClips.length && file.id !== musicClip!.media) {
      const clip = musicClip!;
      if (await apply(onClip(clip.id, (now) => updateClip(now, { media: file.id, src_in_t: { num: 0, den: 1 }, seq_out: now.seq_in + framesOf(file) }))) === 'ok') await analyze(file);
    }
  };

  const settle = useRef<{ timer?: number; media: Set<string> }>({ media: new Set() });
  useEffect(() => () => window.clearTimeout(settle.current.timer), []);
  const onEvent = useCallback((event: ProjectEvent) => {
    if (event.type === 'doc') void store.remote(event);
    if (event.type === 'hold') store.holdChanged(event.hold);
    if (event.type === 'library') void reloadLibrary();
    if (event.type === 'job' && event.job.media_id) {
      const job = event.job;
      if (job.kind === 'music_analyze' && job.media_id === analyzing && job.status !== 'running' && job.status !== 'queued') {
        setAnalyzing(null);
        if (job.status === 'done') void store.apply([{ op: 'marker.set_beat_grid', args: { source: job.media_id } }]);
      }
      if (changesScenes(job)) {
        const pending = settle.current;
        pending.media.add(job.media_id!);
        window.clearTimeout(pending.timer);
        pending.timer = window.setTimeout(() => { for (const id of pending.media) refreshDetail(id); pending.media.clear(); void reloadLists(); }, 300);
      }
    }
  }, [store, analyzing, refreshDetail, reloadLists, reloadLibrary]);
  useProjectEvents([doc.project.id], onEvent);

  const holdRadio = useRadioGroup(HOLD, state.hold ? 'held' : 'open', (next) => void store.setHold(next === 'held'));
  const togglePlayback = () => {
    if (!playing) preview.current?.wakeVideos();
    setPlaying(!playing);
  };
  const showTimeline = () => { bin.source.toTimeline(); };
  const pickCue = (cueLang: string, cue: Pick<Cue, 'id' | 'seq_in'>, focus: boolean) => {
    void nudge.flush(); setPlaying(false); setFrame(cue.seq_in); captions.show(cueLang, { id: cue.id, focus });
  };
  const showView = (next: 'timeline' | 'source') => { setPlaying(false); if (next === 'source') bin.source.toSource(); else showTimeline(); };
  const keys = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, dialog, [role=menu], [role=alertdialog]')) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); void (event.shiftKey ? redo() : undo()); return; }
    if (mod && event.key.toLowerCase() === 'y') { event.preventDefault(); void redo(); return; }
    const step = inSource ? null : frameKey(event);
    if (step) {
      event.preventDefault();
      if (step.kind === 'playhead') { setPlaying(false); setFrame((current) => clampFrame(current + step.delta, geo.docEnd())); }
      else if (canEdit) {
        const id = target.closest<HTMLElement>('.clip.aud')?.dataset.clip ?? (item?.kind === 'cut' ? item.id : sound?.id);
        if (id) nudge.push(id, step.delta);
      }
      return;
    }
    if (mod || event.altKey) return;
    if (inSource) {
      if (event.key === ' ' && (!target.closest('button, a') || target.closest('.preview-fullscreen, .stage-sound'))) { event.preventDefault(); monitor.current?.toggle(); return; }
      const file = bin.picked;
      if (file) {
        const fileScenesList = fileScenes(scenes, file.id);
        sourceKey(event, {
          monitor: monitor.current, scenes: fileScenesList, scene: bin.source.pick!.scene, onScene: bin.source.pickScene, back: () => showView('timeline'),
          put: () => { const piece = choicePiece(file, fileScenesList, bin.source.pick!.scene); if (piece && canEdit) insert(piece); },
        });
      }
      return;
    }
    if (event.code === 'Comma' || event.code === 'Period') { event.preventDefault(); slipBy((event.code === 'Comma' ? -1 : 1) * (event.shiftKey ? 10 : 1)); return; }
    if ((event.key === 'Delete' || event.key === 'Backspace') && (item || cellBox || sound)) { event.preventDefault(); void remove(); return; }
    if ((event.key === 'Delete' || event.key === 'Backspace') && captions.cue && canEdit) { event.preventDefault(); captions.remove(); return; }
    if (event.key === ' ' && (!target.closest('button, a') || target.closest('.preview-fullscreen'))) { event.preventDefault(); togglePlayback(); return; }
    if (event.key !== 'Escape') return;
    if (selected) setSelected(null);
    else if (captions.open) captions.dismiss();
  };
  const keyRef = useRef(keys);
  keyRef.current = keys;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyRef.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
  const jump = (dir: 1 | -1) => {
    const starts = geo.all.map((i) => i.start);
    const next = dir > 0 ? starts.find((s) => s > frame) : [...starts].reverse().find((s) => s < frame);
    setPlaying(false); setFrame(next ?? (dir > 0 ? geo.docEnd() : 0));
  };
  const beat = geo.grid ? geo.beatAt(frame) + 1 : null;

  return (
    <main className="ed">
      <div className="ed-bar">
        <h1 className="ed-title ell">{doc.project.title}</h1>
        <span className="badge kind-badge"><span className="kind-dot" style={{ background: kind.color }} /><span className="ell">{kind.label}</span><span className="sep" aria-hidden="true" />{doc.sequence.w}×{doc.sequence.h}</span>
        <span className="sp" />
        <span className="meta saved" aria-live="polite">{state.saving ? '저장 중' : <><CheckIcon />판 {state.version}</>}</span>
        {director && (
          <span className="hold row">
            <span className="meta">{state.hold ? '에이전트 변경은 거절해요' : '에이전트 쓰기'}</span>
            <span className="seg" role="radiogroup" aria-label="에이전트 쓰기">
              <button type="button" className={!state.hold ? 'on' : undefined} {...holdRadio('open')}>열림</button>
              <button type="button" className={state.hold ? 'on' : undefined} {...holdRadio('held')}>보류</button>
            </span>
          </span>
        )}
        {canEdit && <button type="button" className="ibtn" aria-label="되돌리기" title="되돌리기 (Ctrl+Z)" disabled={!state.mine} onClick={() => void undo()}><UndoIcon /></button>}
        {canEdit && <button type="button" className="ibtn" aria-label="다시 하기" title="다시 하기 (Ctrl+Shift+Z)" onClick={() => void redo()}><RedoIcon /></button>}
        <a className="btn" href={projectPath(doc.project.id)} onClick={followLink}><UploadIcon />올리기</a>
        {state.pendingUndo && <UndoConfirm overwrites={state.pendingUndo.overwrites} onConfirm={() => void undoBatch(state.pendingUndo!.batchId, true)} onCancel={store.cancelUndo} />}
      </div>
      <NoticeBar notice={bin.notice ?? state.notice} onClose={bin.notice ? bin.dismiss : store.dismiss}>
        {!bin.notice && state.notice?.kind === 'agent' && state.notice.batchId && canEdit && <button type="button" className="btn" onClick={() => void undoBatch(state.notice!.batchId!)}><UndoIcon />되돌리기</button>}
      </NoticeBar>
      <div className="ed-main">
        <div ref={search} className="drawer-slot">
          <FileDrawer files={files} scenes={scenes} failed={failed} onRetry={() => void reloadLists()} views={views} used={bin.fileUsed} text={bin.text} onText={bin.setText} sort={bin.sort} onSort={bin.setSort}
            picked={bin.source.pick?.file ?? null} onPick={bin.source.show} projectId={doc.project.id} categoryId={categoryId} fit={fit} onClearFit={() => setFit(null)} canEdit={canEdit} />
        </div>
        <Splitter screen="editor" name="left" label="편집 씬 목록 크기" target=".drawer-slot" neighbor=".pv" variable="--split-left" edge="end" min={220} neighborMin={360} />
        <section className="panel pv" aria-label="미리보기">
          <div className="pv-head">
            <ViewSeg view={inSource ? 'source' : 'timeline'} canSource={bin.picked !== null} onView={showView} />
            <span className="pv-hold" hidden={inSource}>
            {cueLangs.length > 1 && (
              <span className="seg" role="radiogroup" aria-label="미리보기 언어">
                {cueLangs.map((lang) => <button key={lang} type="button" className={lang === previewLang ? 'on' : undefined} {...langRadio(lang)}>{lang}</button>)}
              </span>
            )}
            <span className="sp" />
            {beat !== null && beat > 0 && <span className="meta">비트 {beat}</span>}
            <span className="tc">{timecode(frame, fps)}</span>
            </span>
            <span ref={setClockSlot} className="src-clock" hidden={!inSource} />
          </div>
          <div className="pv-hold" hidden={inSource}>
          <Preview ref={preview} items={geo.all} sequence={doc.sequence} frame={frame} playing={playing} fps={fps} sources={sources} lang={previewLang} end={Math.max(geo.docEnd(), 1)}
            audio={doc.audio} details={details}
            refreshDetail={refreshDetail} onFrame={setFrame} onStop={() => setPlaying(false)}>
            <TextLayer doc={doc} lang={previewLang} frame={frame} media={media} />
          </Preview>
          <div className="transport">
            <span />
            <div className="playback-buttons">
            <button type="button" className="ibtn solid" aria-label="앞 컷" title="앞 컷" onClick={() => jump(-1)}><SkipBackIcon /></button>
            <button type="button" className="ibtn solid big" aria-label={playing ? '멈춤' : '재생'} title={playing ? '멈춤' : '재생'} disabled={geo.docEnd() === 0} onClick={() => { if (!playing && frame >= geo.docEnd()) setFrame(0); togglePlayback(); }}>{playing ? <PauseGlyph /> : <PlayGlyph />}</button>
            <button type="button" className="ibtn solid" aria-label="다음 컷" title="다음 컷" onClick={() => jump(1)}><SkipNextIcon /></button>
            </div>
            <span className="meta ell">{geo.itemAt(frame)?.kind === 'cut' ? labelOf((geo.itemAt(frame) as { cut: Cut }).cut) : geo.itemAt(frame)?.kind === 'slate' ? '슬레이트' : ''}</span>
          </div>
          </div>
          {inSource && bin.picked && <SourceMonitor handle={monitor} file={bin.picked} detail={details.get(bin.picked.id)} scenes={fileScenes(scenes, bin.picked.id)} picked={bin.source.pick!.scene}
            onPick={bin.source.pickScene} refreshDetail={refreshDetail} onScene={bin.setCurrent} clockSlot={clockSlot} />}
        </section>
        <Splitter screen="editor" name="right" label="편집 속성 크기" target=".insp" neighbor=".pv" variable="--split-right" edge="start" min={220} neighborMin={360} />
        {inSource && bin.picked && <SourcePanel file={bin.picked} views={views.get(bin.picked.id)} scenes={fileScenes(scenes, bin.picked.id)} detecting={detecting.has(bin.picked.id)} picked={bin.source.pick!.scene} current={bin.current} used={used}
          fileUsed={(bin.fileUsed.get(bin.picked.id) ?? 0) > 0} fit={fit} canEdit={canEdit} onPick={bin.source.pickScene} onPut={insert} onRemove={() => void bin.remove()} />}
        {!inSource && item?.kind === 'cut' && <CutInspector cut={item.cut} scene={item.cut.scene ? sceneById.get(item.cut.scene) : undefined} mediaName={nameOf(item.cut.media)} thumb={thumbOf(item.cut)} fps={fps} sound={soundOf(item.cut.media)} canEdit={canEdit} onSlip={slipBy} onEdit={(build) => apply(onCut(item.id, build))} onRemove={() => void remove()} />}
        {!inSource && item?.kind === 'slate' && <SlateInspector slate={item.slate} fps={fps} lengthFrames={item.end - item.start} langs={langs} canEdit={canEdit} onText={(lang, value) => void apply(onSlate(item.id, (now) => updateSlate(now, { ...now.text, [lang]: value })))} onRemove={() => void remove()} />}
        {!inSource && cellBox && <CellInspector key={cellBox.id} cell={cellBox.cell} fps={fps} canEdit={canEdit} limit={(edge, at) => clampCell(doc, cellBox.id, edge, at)} onResize={(next) => cellActions.resize(cellBox.cell, next)}
          onSplit={(parts) => void cellActions.split(cellBox, parts)} onMerge={neighborCell(geo, cellBox) ? () => cellActions.merge(cellBox) : null} onRemove={() => void remove()} />}
        {!inSource && sound && <AudioInspector key={sound.id} clip={sound} name={nameOf(sound.media)} fps={fps} duration={durationOf(sound.media)} canEdit={canEdit} onEdit={(build) => apply(onClip(sound.id, build))} onRemove={() => void remove()} />}
        {!inSource && !item && !cellBox && !sound && !captions.open && <EmptyInspector />}
        {captions.open && <CaptionInspector mode={captions} doc={doc} projectId={doc.project.id} version={state.version} lang={captionLang} langs={captionLangs} onLang={setPickedLang}
          onSelect={(cue) => pickCue(captionLang, cue, true)} edit={text.edit} reload={() => store.load()} canEdit={canEdit} frame={frame} />}
      </div>
      <Splitter screen="editor" name="bottom" label="편집 타임라인 높이" target=".ed-tl" neighbor=".ed-main" variable="--split-timeline" axis="y" edge="start" min={160} neighborMin={360} />
      <section className="panel ed-tl">
        <BeatBar grid={doc.markers.beat_grid} music={music} analyzing={analyzing !== null} canEdit={canEdit} hasMusicClip={Boolean(musicClip)} captions={captions}
          onPickMusic={(m) => void pickMusic(m)} onSwapMusic={musicClips.length ? (anchor) => openSounds(null, anchor) : null} onReanalyze={() => { if (musicClip) void analyze(musicClip.media); }} onGrid={setGrid} onFillBeat={cellActions.fill}
          zoom={{ value: geo.zoom, min: geo.minZoom, zoomIn: () => timeline.current?.zoomTo(geo.zoom * ZOOM_STEP), zoomOut: () => timeline.current?.zoomTo(geo.zoom / ZOOM_STEP), fit: () => timeline.current?.fit() }} />
        {geo.all.length === 0 && <p className="meta tl-empty">{geo.grid ? '씬을 빈 칸에 끌어 놓으세요' : '씬을 여기에 끌어 놓으세요'}</p>}
        <div className="tl-wrap">
          <Tracks geo={geo} frame={frame} selected={selected} nudged={nudge.moving} selectedCue={captions.picked?.id ?? null} onCue={(cueLang, cue) => pickCue(cueLang, cue, false)} playing={playing} thumb={thumbOf} label={labelOf} mediaName={nameOf} clips={doc.audio.clips} canEdit={canEdit} room={roomOf} handle={timeline} onZoom={setZoom} onView={setView}
            onSelect={(id) => { void nudge.flush(); showTimeline(); setSelected(id); const picked = geo.all.find((i) => i.id === id) ?? geo.cells.find((box) => box.id === id); if (picked && !playing) setFrame(picked.start); }} onSeek={(f) => { showTimeline(); setFrame(f); }}
            onScrubStart={() => { resumeScrub.current = playing; setPlaying(false); }} onScrubEnd={() => { if (resumeScrub.current) { preview.current?.wakeVideos(); setPlaying(true); } resumeScrub.current = false; }}
            onDrop={(item, spot) => { const piece = pieceOfDrag(item, sceneById, files); if (piece && canEdit) place(piece, spot); }}
            onMove={(cut, target) => void move(cut, target)} onShort={() => bin.tell(SHORT_CUT)}
            onTrim={(cut, edge, target) => {
              const { slot, delta } = target;
              if (slot && cut.slot) void apply(onCut(cut.id, (now) => (now.slot ? [trimSlot(now, slot, (b) => gridFrame(geo.grid!, b, fps), fps)] : [])));
              else if (delta) void apply(onCut(cut.id, (now) => trimFree(now, edge, delta, fps)));
            }}
            onSlotMenu={(bar, anchor) => { if (canEdit) cellActions.openBar(bar, anchor); }} onMenu={cellActions.openMenu} onHeadMenu={trackMenu.open} onSlide={(clip, seqIn) => void slide(clip, seqIn)} onAddSound={openSounds}
            onResize={(cell, next) => void cellActions.resize(cell, { ...(next.seqIn !== cell.seq_in ? { seq_in: next.seqIn } : {}), ...(next.seqOut !== cell.seq_out ? { seq_out: next.seqOut } : {}) })} />
          {cellActions.menuNode}
          {trackMenu.menuNode}
          {soundMenu && (
            <SoundMenu anchor={soundMenu.anchor} label={soundMenu.track === null ? '음악 바꾸기' : '소리 더하기'} files={music} current={soundMenu.track === null ? musicClip?.media ?? null : null}
              uploadPath={projectPath(doc.project.id)} onPick={(file) => void pickSound(file)} onClose={closeSounds} />
          )}
        </div>
      </section>
      {cellActions.modalNode}
    </main>
  );
}
