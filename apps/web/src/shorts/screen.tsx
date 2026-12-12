import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NoticeBar } from '../ui/controls';
import { Splitter } from '../ui/splitter';
import type { Me } from '../api';
import type { Catalog } from '../catalog';
import { kindView, type KindView } from '../kinds';
import { useSelectionReport } from '../doc/selection-report';
import { fpsOf, hasSound, probeOf, proxyOf } from '../doc/time';
import type { Cut, MediaViews, Op } from '../doc/types';
import { useProjectEvents, useStore, type ProjectEvent } from '../hooks';
import { changesScenes } from '../library/jobs';
import { finalPath, navigate } from '../router';
import { LoadError } from '../screens/projects';
import { SHORT_FILE, useBin } from '../timeline/bin';
import { cutThumb, opContext, useEditorData } from '../timeline/data';
import { pieceOfDrag, type DragItem } from '../timeline/drag';
import { fileScenes } from '../timeline/drawer';
import { clampFrame, frameKey, nudgePress } from '../timeline/keys';
import { Geometry } from '../timeline/layout';
import { choicePiece, dropAt, insertPiece, pieceFrames, SHORT, withSound, type Piece, type Placement } from '../timeline/ops';
import type { PreviewControls, Source } from '../timeline/preview';
import { SourceMonitor, sourceKey, ViewSeg, type SourceMonitorHandle } from '../timeline/source-monitor';
import { SourcePanel } from '../timeline/source-panel';
import { useStacked } from '../timeline/use-stacked';
import { AgentBar, ShortsBar } from './bar';
import { CaptionPanel, type CuePick } from './captions';
import { Dock, markClass, type DockTab } from './dock';
import { Inspector, type InspectorTab } from './inspector';
import { Lanes } from './lanes';
import { cuesOf, langsOf, type Cue } from './local-ops';
import { Monitor, type Centering } from './monitor';
import { ShortsStore, type ShortsState } from './store';
import './shorts.css';

export function ShortsSkeleton() {
  return (
    <main className="ed short" aria-busy="true" aria-label="불러오는 중">
      <div className="ed-bar"><span className="skeleton line short" /></div>
      <div className="short-main">
        <aside className="panel dock"><span className="skeleton line" /></aside>
        <section className="panel mon"><div className="vstage-wrap"><div className="vstage skeleton" /></div></section>
        <aside className="panel insp short-insp"><span className="skeleton line" /></aside>
      </div>
      <section className="panel short-tl"><span className="skeleton line short" /><div className="stl-skeleton skeleton" /></section>
    </main>
  );
}

type Props = { me: Me; projectId: string; catalog: Catalog };

export function ShortsScreen({ me, projectId, catalog }: Props) {
  const actor = me.email ?? me.actor ?? '';
  const store = useMemo(() => new ShortsStore(projectId, actor), [projectId, actor]);
  const state = useStore(store);
  useEffect(() => { void store.load(); }, [store]);
  const ready = catalog.status === 'ready' ? catalog : null;
  const project = ready?.projects.find((p) => p.id === projectId);
  if (state.status === 'error') return <main className="ed solo"><LoadError message="숏츠를 불러오지 못했어요" onRetry={store.retry} /></main>;
  if (state.status === 'loading' || !state.doc || !ready || !project) return <ShortsSkeleton />;
  return <Shorts me={me} store={store} categoryId={project.category_id} kind={kindView(ready.kinds, project.kind)} />;
}

function Shorts({ me, store, categoryId, kind }: { me: Me; store: ShortsStore; categoryId: string; kind: KindView }) {
  const state = useStore<ShortsState>(store);
  const doc = state.doc!;
  useEffect(() => store.release, [store]);
  const geo = useMemo(() => new Geometry(doc), [doc]);
  const { media, files, libraryIds, scenes, detecting, failed, details, reloadLists, reloadLibrary, refreshDetail } = useEditorData(doc.project.id, doc);
  const context = useMemo(() => opContext(media, scenes, details), [media, scenes, details]);
  useEffect(() => store.setContext(context), [store, context]);
  const bin = useBin({ projectId: doc.project.id, files, cuts: doc.cuts, reloadLibrary });
  const stacked = useStacked();
  const monitor = useRef<SourceMonitorHandle>(null);
  const inSource = bin.source.view === 'source' && bin.picked !== null;
  const pickedFile = bin.picked;
  const canEdit = me.role !== 'worker';
  const langs = useMemo(() => langsOf(doc), [doc]);
  const [lang, setLang] = useState(langs[0]);
  const [selectedCut, setSelectedCut] = useState<string | null>(() => [...doc.cuts].sort((a, b) => a.seq_in - b.seq_in)[0]?.id ?? null);
  const [selectedCue, setSelectedCue] = useState<CuePick | null>(null);
  const [dockTab, setDockTab] = useState<DockTab>('cuts');
  const [tab, setTab] = useState<InspectorTab>('layout');
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const preview = useRef<PreviewControls>(null);
  const [mask, setMask] = useState(false);
  const [centering, setCentering] = useState<Centering>(null);
  const [snap, setSnap] = useState(true);
  const [changedOnly, setChangedOnly] = useState(false);
  const [dragged, setDragged] = useState<Piece | null>(null);
  const anchor = useRef(selectedCut);
  anchor.current = selectedCut;

  const sceneById = useMemo(() => new Map(scenes.map((s) => [s.id, s])), [scenes]);
  const mediaById = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const views = useMemo(() => new Map<string, MediaViews>([...details].map(([id, d]) => [id, d.views])), [details]);
  const sources = useMemo(() => new Map<string, Source & { alpha: boolean }>([...details].map(([id, d]) => [id, { url: d.views.proxy_url, fps: fpsOf(probeOf(d.probe), proxyOf(d.proxy)), still: d.kind === 'image' ? d.url : null, alpha: probeOf(d.probe)?.has_alpha === true }])), [details]);
  const used = useMemo(() => new Map(doc.cuts.filter((c) => c.scene).map((c) => [c.scene!, 0])), [doc]);
  const nameOf = (id: string) => mediaById.get(id)?.name ?? details.get(id)?.name ?? id;
  const label = (cut: Cut) => (cut.scene && sceneById.get(cut.scene)?.label) || nameOf(cut.media);
  const thumb = (cut: Cut) => cutThumb(cut, details.get(cut.media), scenes);
  const cut = doc.cuts.find((c) => c.id === selectedCut) ?? null;
  const pickedCue = cuesOf(doc)[lang]?.find((c) => c.id === selectedCue?.id);
  useSelectionReport(doc.project.id, { view: 'shorts', frame, item: cut ? { kind: 'cut', id: cut.id } : null, cue: pickedCue ? { id: pickedCue.id, lang } : null }, playing);
  const resumeScrub = useRef(false);
  const marks = { changedOnly: changedOnly && Boolean(state.agent), added: state.agent?.added ?? new Set<string>(), fixed: state.agent?.fixed ?? new Set<string>() };
  const mark = (key: string) => markClass(key, marks);
  const edit = useCallback((ops: Op[], merge?: string) => { if (canEdit) void store.edit(ops, { merge }); }, [store, canEdit]);

  const pickCut = (picked: Cut) => { store.release(); bin.source.toTimeline(); setSelectedCut(picked.id); setPlaying(false); setFrame(picked.seq_in); if (tab === 'captions') setTab('layout'); };
  const pickCue = (cueLang: string, cue: Pick<Cue, 'id' | 'seq_in'>, focus: boolean) => { store.release(); bin.source.toTimeline(); setLang(cueLang); setSelectedCue({ id: cue.id, focus }); setTab('captions'); setPlaying(false); setFrame(cue.seq_in); };
  const durationOf = (media: string) => probeOf(details.get(media)?.probe ?? null)?.duration ?? null;
  const soundOf = (media: string) => hasSound(files?.find((f) => f.id === media) ?? details.get(media));
  const put = (build: (now: Geometry) => Placement) => {
    if (!canEdit) return;
    const placed = build(new Geometry(store.state.doc!));
    if (placed === SHORT) { bin.tell(SHORT_FILE); return; }
    const { id, ops } = placed;
    const previous = anchor.current;
    const saved = store.edit(ops);
    anchor.current = id;
    setSelectedCut(id);
    void saved.then((outcome) => {
      if (outcome === 'ok') return;
      if (anchor.current === id) anchor.current = previous;
      setSelectedCut((current) => (current === id ? previous : current));
    });
  };
  const place = (piece: Piece) => put((now) => withSound(insertPiece(now, now.doc.cuts.find((c) => c.id === anchor.current) ?? null, piece, durationOf(piece.media)), soundOf(piece.media)));
  const dropOn = (item: DragItem, at: number) => {
    const piece = pieceOfDrag(item, sceneById, files);
    setDragged(null);
    if (piece) put((now) => withSound(dropAt(now, at, piece, durationOf(piece.media)), soundOf(piece.media)));
  };
  const render = () => void store.barrier(async () => navigate(finalPath(doc.project.id, true)));
  const jump = (dir: 1 | -1) => {
    const starts = geo.items.map((i) => i.start);
    const next = dir > 0 ? starts.find((s) => s > frame) : [...starts].reverse().find((s) => s < frame);
    setPlaying(false); setFrame(next ?? (dir > 0 ? geo.docEnd() : 0));
  };

  const settle = useRef<{ timer?: number; media: Set<string> }>({ media: new Set() });
  useEffect(() => () => window.clearTimeout(settle.current.timer), []);
  const onEvent = useCallback((event: ProjectEvent) => {
    if (event.type === 'doc') void store.remote(event);
    if (event.type === 'hold') store.holdChanged(event.hold);
    if (event.type === 'library') void reloadLibrary();
    if (event.type === 'job' && event.job.media_id && changesScenes(event.job)) {
      const pending = settle.current;
      pending.media.add(event.job.media_id);
      window.clearTimeout(pending.timer);
      pending.timer = window.setTimeout(() => { for (const id of pending.media) refreshDetail(id); pending.media.clear(); void reloadLists(); }, 300);
    }
  }, [store, refreshDetail, reloadLists, reloadLibrary]);
  useProjectEvents([doc.project.id], onEvent);

  const togglePlayback = () => {
    if (!playing) preview.current?.wakeVideos();
    setPlaying(!playing);
  };
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, dialog, [role=alertdialog]')) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); void (event.shiftKey ? store.redo() : store.undoMine()); return; }
    const step = inSource ? null : frameKey(event);
    if (step) {
      event.preventDefault();
      if (step.kind === 'playhead') { setPlaying(false); setFrame((current) => clampFrame(current + step.delta, geo.docEnd())); }
      else if (canEdit && selectedCut) {
        const press = nudgePress(store.state.doc!, selectedCut, step.delta);
        if (press) void store.apply(...press);
      }
      return;
    }
    if (event.key === ' ' && (!target.closest('button, a') || target.closest('.preview-fullscreen, .stage-sound'))) { event.preventDefault(); if (inSource) monitor.current?.toggle(); else togglePlayback(); return; }
    if (inSource && bin.picked) {
      const file = bin.picked;
      const list = fileScenes(scenes, file.id);
      sourceKey(event, {
        monitor: monitor.current, scenes: list, scene: bin.source.pick!.scene, onScene: bin.source.pickScene, back: () => showView('timeline'),
        put: () => { const piece = choicePiece(file, list, bin.source.pick!.scene); if (piece) place(piece); },
      });
    }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
  const showView = (next: 'timeline' | 'source') => { setPlaying(false); if (next === 'source') bin.source.toSource(); else bin.source.toTimeline(); };
  const notice = <NoticeBar notice={bin.notice ?? state.notice} onClose={bin.notice ? bin.dismiss : store.dismiss} />;

  return (
    <main className="ed short" aria-label="숏츠 편집">
      <ShortsBar me={me} store={store} state={state} doc={doc} kind={kind} />
      {stacked && notice}
      {state.agent && <AgentBar store={store} state={state} doc={doc} changedOnly={changedOnly} onChangedOnly={setChangedOnly} onRender={render} canEdit={canEdit} />}
      <div className="short-main">
        <Dock tab={dockTab} onTab={setDockTab} doc={doc} agent={state.agent} selected={selectedCut} marks={marks} label={label} thumb={thumb}
          onCut={pickCut} onCue={(cueLang, id) => { const found = doc.texts[cueLang] as Cue[] | undefined; const cue = found?.find((c) => c.id === id); if (cue) pickCue(cueLang, cue, false); }}
          library={{ files, scenes, failed, onRetry: () => void reloadLists(), views, used: bin.fileUsed, text: bin.text, onText: bin.setText, sort: bin.sort, onSort: bin.setSort, likedOnly: bin.likedOnly, onLikedOnly: bin.setLikedOnly, picked: bin.source.pick?.file ?? null, onPick: bin.source.show, categoryId, projectId: doc.project.id, canEdit, onDrag: setDragged }} />
        <Splitter screen="shorts" name="left" label="숏츠 목록 크기" target=".dock" neighbor=".mon" variable="--split-left" edge="end" min={220} neighborMin={440} />
        <Monitor previewRef={preview} notice={stacked ? null : notice} head={<ViewSeg view={inSource ? 'source' : 'timeline'} canSource={bin.picked !== null} onView={showView} />}
          sourceView={inSource && pickedFile ? (clockSlot) => <SourceMonitor handle={monitor} clockSlot={clockSlot} file={pickedFile} detail={details.get(pickedFile.id)} scenes={fileScenes(scenes, pickedFile.id)} picked={bin.source.pick!.scene} onPick={bin.source.pickScene} refreshDetail={refreshDetail} onScene={bin.setCurrent} /> : null}
          doc={doc} geo={geo} frame={frame} playing={playing} sources={sources} refreshDetail={refreshDetail} lang={lang} langs={langs} onLang={setLang} mask={mask} onMask={setMask} label={label}
          details={details} media={media} library={libraryIds} selected={cut}
          onFrame={setFrame} onStop={() => setPlaying(false)} onPlay={() => { if (!playing && frame >= geo.docEnd()) setFrame(0); togglePlayback(); }} onJump={jump}
          onPos={(target, pos) => edit([{ op: 'cut.set_motion', target_id: target.id, args: { pos } }], `motion:${target.id}`)} canEdit={canEdit} centering={centering} onCentering={setCentering} />
        <Splitter screen="shorts" name="right" label="숏츠 속성 크기" target=".short-insp" neighbor=".mon" variable="--split-right" edge="start" min={300} neighborMin={440} />
        {inSource && bin.picked ? (
          <SourcePanel className="short-insp" file={bin.picked} views={views.get(bin.picked.id)} scenes={fileScenes(scenes, bin.picked.id)} detecting={detecting.has(bin.picked.id)} picked={bin.source.pick!.scene} current={bin.current} used={used}
            fileUsed={(bin.fileUsed.get(bin.picked.id) ?? 0) > 0} fit={null} likedOnly={bin.likedOnly} canEdit={canEdit} onPick={bin.source.pickScene} onPut={place} onDrag={setDragged} onRemove={() => void bin.remove()} />
        ) : <Inspector tab={tab} onTab={setTab} doc={doc} cut={cut} media={mediaById} edit={edit} canEdit={canEdit} centering={centering} onCentering={setCentering}
          captions={<CaptionPanel doc={doc} projectId={doc.project.id} version={state.version} lang={lang} langs={langs} onLang={setLang} pick={selectedCue}
            onSelect={(cue) => pickCue(lang, cue, true)} edit={edit} reload={() => store.load()} write={(send) => store.barrier(send)} canEdit={canEdit} marks={mark} frame={frame} />} />}
      </div>
      <Splitter screen="shorts" name="bottom" label="숏츠 타임라인 높이" target=".short-tl" neighbor=".short-main" variable="--split-timeline" axis="y" edge="start" min={160} neighborMin={440} />
      <Lanes doc={doc} geo={geo} frame={frame} lang={lang} langs={langs} selectedCut={selectedCut} selectedCue={selectedCue?.id ?? null} snap={snap} onSnap={setSnap} marks={mark} label={label}
        onSeek={(f) => { bin.source.toTimeline(); setFrame(f); }} onScrubStart={() => { resumeScrub.current = playing; setPlaying(false); }} onScrubEnd={() => { if (resumeScrub.current) { preview.current?.wakeVideos(); setPlaying(true); } resumeScrub.current = false; }}
        onCut={pickCut} onCue={(cueLang, cue) => pickCue(cueLang, cue, false)}
        dragLength={dragged && canEdit ? pieceFrames(dragged, doc.sequence.fps, durationOf(dragged.media)) : null} onDrop={dropOn} />
    </main>
  );
}
