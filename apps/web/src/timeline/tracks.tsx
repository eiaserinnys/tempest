import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type Ref } from 'react';
import { Splitter } from '../ui/splitter';
import { lengthLabel } from '../doc/time';
import type { AudioClip, Cell, Cut, MediaDetail, Slot } from '../doc/types';
import { packRows, type Cue } from '../shorts/local-ops';
import { MusicIcon, PlusIcon, TextIcon, VideoIcon } from '../icons';
import { CutPictures } from './cut-pictures';
import { CutSound } from './cut-sound';
import { dragOf, type DragItem } from './drag';
import { elementOf, type Target } from './element-kinds';
import type { Press } from './keys';
import { clampZoom, fpsValue, trackKind, type Bar, type CellBox, type Geometry, type Item } from './layout';
import type { MenuAt } from './menus';
import { dockOf } from './replace';
import { beatLines, rulerMarks } from './ruler';
import type { HeadMenuRequest, HeadTrack } from './track-menu';
import { trackRows } from './track-rows';
import { useCutStrips } from './use-cut-strips';
import { useElementDrag, type SlipDrag } from './use-element-drag';
import type { Waves } from './use-peaks';
import { Waveform } from './waveform-canvas';
import { WHEEL_ZOOM } from './zoom';

export type TimelineHandle = { zoomTo: (zoom: number) => void; fit: () => void };
type ZoomAnchor = { frame: number; view: number };
const RULER_CHUNK_PX = 256;
const FREE_LANE = -1;
const isMenuKey = (event: { key: string; shiftKey: boolean }) => event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
const elementId = (node: HTMLElement | null) => node?.dataset.cut ?? node?.dataset.slate ?? node?.dataset.clip ?? node?.dataset.cue;
export type TrackMenuRequest = { anchor: HTMLElement; at?: MenuAt; pressedTop?: number } & ({ elementId: string; cellId?: string | null; create?: { track: number; frame: number } } | { cellId: string; elementId?: undefined } | { track: number; frame: number });
export type TrackActions = {
  onSelect: (id: string | null) => void; onSeek: (frame: number) => void; onDrop: (item: DragItem, spot: Bar | Cell | null) => void; onReplace: (item: DragItem, cut: Cut) => void;
  onScrubStart: () => void; onScrubEnd: () => void;
  onPress: (id: string, press: Press, refocus: boolean) => void; onShort: () => void;
  onSlotMenu: (bar: Bar, anchor: HTMLElement) => void; onMenu: (request: TrackMenuRequest) => void; onHeadMenu: (request: HeadMenuRequest) => void; onCue: (lang: string, cue: Cue) => void;
  onAddSound: (track: string, anchor: HTMLElement) => void;
  onSlipDrag: (slip: SlipDrag | null) => void; onSlip: (slip: SlipDrag) => void;
};
type Props = TrackActions & { geo: Geometry; frame: number; selected: string | null; nudged: string | null; selectedCue: string | null; playing: boolean; thumb: (cut: Cut) => string | null; label: (cut: Cut) => string; mediaName: (id: string) => string; clips: AudioClip[]; canEdit: boolean; room: (cut: Cut) => number | null; duration: (media: string) => number | null; handle: Ref<TimelineHandle>; onZoom: (zoom: number) => void; onView: (width: number) => void; detail: (media: string) => MediaDetail | undefined; onStrips: (media: string[]) => void; waves: Waves; voiced: ReadonlySet<string> };

export function Tracks(props: Props) {
  const { geo, frame, selected, nudged, selectedCue, playing, thumb, label, mediaName, clips, canEdit } = props;
  const scroll = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const pinnedTop = useRef(0);
  const [hover, setHover] = useState<number | string | null>(null);
  useEffect(() => {
    const ended = () => setHover(null);
    document.addEventListener('dragend', ended);
    return () => document.removeEventListener('dragend', ended);
  }, []);
  const grid = geo.grid;
  const [scrolled, setScrolled] = useState(0);
  const [scrolledZoom, setScrolledZoom] = useState(geo.zoom);
  const chunk = (left: number) => setScrolled(Math.floor(left / RULER_CHUNK_PX) * RULER_CHUNK_PX);
  const span = geo.view || geo.width();
  const marks = useMemo(() => rulerMarks(geo, scrolled - span, scrolled + span + RULER_CHUNK_PX), [geo, scrolled, span]);
  const near = { from: scrolled - span, to: scrolled + span * 2 + RULER_CHUNK_PX };
  const strips = useCutStrips({ geo, canvas, ...near, seen: { from: scrolled, to: scrolled + span + RULER_CHUNK_PX }, settled: scrolledZoom === geo.zoom, detail: props.detail, onStrips: props.onStrips });
  const rows = useMemo(() => trackRows(geo.doc), [geo]);
  const packed = useMemo(() => new Map(rows.flatMap((row) => (row.kind === 'text' ? [[row.track, packRows(row.cues)] as const] : []))), [rows]);
  const zoomNow = useRef(geo.zoom);
  const anchor = useRef<ZoomAnchor | null>(null);
  const latest = useRef({ geo, frame, onZoom: props.onZoom });
  latest.current = { geo, frame, onZoom: props.onZoom };

  const zoomTo = (next: number, clientX?: number) => {
    const node = scroll.current; const body = canvas.current;
    const { geo: now, frame: at, onZoom } = latest.current;
    const target = Math.max(now.minZoom, clampZoom(next));
    if (target === now.zoom) { anchor.current = null; zoomNow.current = target; return; }
    if (node && body) {
      const head = body.offsetLeft;
      const playhead = now.x(at) + head - node.scrollLeft;
      const view = clientX !== undefined ? clientX - node.getBoundingClientRect().left
        : playhead >= head && playhead <= node.clientWidth ? playhead : head + (node.clientWidth - head) / 2;
      anchor.current ??= { frame: (node.scrollLeft + view - head) / now.pxPerFrame(), view };
    }
    zoomNow.current = target;
    onZoom(target);
  };
  useImperativeHandle(props.handle, () => ({
    zoomTo: (next) => zoomTo(next),
    fit: () => {
      const body = canvas.current; if (!body) return;
      anchor.current = { frame: 0, view: body.offsetLeft };
      zoomTo(latest.current.geo.minZoom);
    },
  }));
  useLayoutEffect(() => {
    zoomNow.current = geo.zoom;
    const node = scroll.current; const pinned = anchor.current; anchor.current = null;
    if (node && pinned) node.scrollLeft = Math.max(0, pinned.frame * geo.pxPerFrame() + canvas.current!.offsetLeft - pinned.view);
    if (node) chunk(node.scrollLeft);
    setScrolledZoom(geo.zoom);
  }, [geo.zoom]);
  const { onView } = props;
  useLayoutEffect(() => {
    const node = scroll.current!; const body = canvas.current!;
    const measure = () => onView(node.clientWidth - body.offsetLeft);
    const observer = new ResizeObserver(measure);
    observer.observe(node); observer.observe(node.querySelector('.tl-heads')!);
    measure();
    return () => observer.disconnect();
  }, [onView]);
  useEffect(() => {
    const node = scroll.current; if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(zoomNow.current * Math.exp(-event.deltaY * WHEEL_ZOOM), event.clientX);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, []);

  useEffect(() => {
    const node = scroll.current; if (!node || !playing) return;
    const x = geo.x(frame);
    const visible = node.clientWidth - canvas.current!.offsetLeft;
    if (x < node.scrollLeft || x > node.scrollLeft + visible - 40) node.scrollLeft = Math.max(0, x - 80);
  }, [frame, playing, geo]);
  useLayoutEffect(() => {
    const node = scroll.current; const span = nudged ? elementOf(geo.doc, nudged) : null; if (!node || !span) return;
    const from = geo.x(span.start); const to = geo.x(span.end);
    const view = node.clientWidth - canvas.current!.offsetLeft; const keep = Math.min(to - from, view / 2);
    node.scrollLeft = Math.min(Math.max(node.scrollLeft, from + keep - view), to - keep);
  }, [nudged, geo]);

  const slips = (id: string) => {
    const cut = geo.doc.cuts.find((other) => other.id === id);
    if (cut) return props.detail(cut.media)?.kind !== 'image' && props.room(cut) !== null;
    const clip = clips.find((other) => other.id === id);
    return Boolean(clip) && props.duration(clip!.media) !== null;
  };
  const tap = (id: string) => {
    const row = rows.find((other) => other.kind === 'text' && other.cues.some((cue) => cue.id === id));
    if (row?.kind === 'text') props.onCue(row.track, row.cues.find((cue) => cue.id === id)!); else props.onSelect(id);
  };
  const drag = useElementDrag({
    env: { geo, playhead: frame, room: props.room, duration: props.duration }, scroll, canvas, canEdit, slips,
    onTap: tap, onShort: props.onShort, onDrop: props.onPress, onSlipDrag: props.onSlipDrag, onSlip: props.onSlip,
  });
  const down = (id: string, mode: 'move' | 'in' | 'out') => (event: Parameters<ReturnType<typeof drag.start>>[0]) => {
    pinnedTop.current = scroll.current!.getBoundingClientRect().top;
    drag.start(id, mode)(event);
  };
  useLayoutEffect(() => {
    if (!drag.held?.slip) return;
    const pushed = scroll.current!.getBoundingClientRect().top - pinnedTop.current;
    if (pushed) window.scrollBy({ top: pushed, behavior: 'instant' });
  }, [selected]);
  const heldClass = (id: string) => (drag.held?.moved && drag.held.id === id ? (drag.held.slip ? ' slipping' : ' lifted') : '');
  const edges = (id: string) => <><span className="edge in" aria-hidden="true" onPointerDown={down(id, 'in')} /><span className="edge out" aria-hidden="true" onPointerDown={down(id, 'out')} /></>;
  const confirm = (pick: () => void) => (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); } };

  const frameOf = (clientX: number) => geo.frameAt(clientX - canvas.current!.getBoundingClientRect().left);
  const accepts = (event: DragEvent) => dragOf(event) !== null;
  const dropOn = (spot: Bar | Cell | null, filled?: Cut) => (event: DragEvent) => {
    const item = dragOf(event);
    if (!item) return;
    event.preventDefault(); event.stopPropagation(); setHover(null);
    if (filled) props.onReplace(item, filled); else props.onDrop(item, spot);
  };
  const openMenu = (event: MouseEvent | KeyboardEvent, track: number | null) => {
    const source = event.target as HTMLElement;
    const point = 'clientX' in event ? { x: event.clientX, y: event.clientY } : null;
    const box = source.closest<HTMLElement>('[data-cell]');
    const clip = source.closest<HTMLElement>('.clip');
    const id = elementId(clip);
    if (track === null && !id) return;
    event.preventDefault();
    if (!canEdit) return;
    const lane = source.closest<HTMLElement>('.tl-lane')!;
    const at = point ? { left: point.x, top: point.y, bottom: point.y } : undefined;
    if (id) {
      const create = !point && track !== null ? { track, frame } : undefined;
      props.onMenu({ elementId: id, cellId: geo.doc.cuts.find((cut) => cut.id === id)?.cell_id, create, at, anchor: clip!.querySelector<HTMLElement>('.clip-body') ?? clip! });
    } else if (box) {
      props.onMenu({ cellId: box.dataset.cell!, at, anchor: point ? box.querySelector<HTMLElement>('.cell-body')! : source });
    } else if (!point) {
      const row = lane.getBoundingClientRect();
      props.onMenu({ track: track!, frame, anchor: source, at: { left: canvas.current!.getBoundingClientRect().left + geo.x(frame), top: row.top, bottom: row.bottom } });
    } else {
      props.onMenu({ track: track!, frame: frameOf(point.x), anchor: lane, at });
    }
  };
  const menus = (track: number | null) => ({
    onContextMenu: (event: MouseEvent) => openMenu(event, track),
    onKeyDown: (event: KeyboardEvent) => { if (isMenuKey(event)) openMenu(event, track); },
  });

  const openHeadMenu = (source: HTMLElement, point: { x: number; y: number } | null) => {
    const head = source.closest<HTMLElement>('.tl-head');
    if (head?.dataset.lang !== undefined) return;
    const { video, audio } = head?.dataset ?? {};
    const track: HeadTrack | null = video ? { kind: 'video', track: Number(video) } : audio !== undefined ? { kind: 'audio', track: audio } : null;
    props.onHeadMenu({ head: track, anchor: track ? head! : scroll.current!.querySelector<HTMLElement>('.ruler-head')!, at: point ? { left: point.x, top: point.y, bottom: point.y } : undefined });
  };

  const renderSlot = (bar: Bar) => (
    <div
      key={bar.index} className={hover === bar.index ? 'slot-empty over' : 'slot-empty'} style={{ left: geo.x(bar.start), width: geo.x(bar.end) - geo.x(bar.start) }}
      data-slot={`${bar.slot.from_marker}-${bar.slot.to_marker}`}
      onDragOver={(e) => { if (accepts(e)) { e.preventDefault(); setHover(bar.index); } }} onDragLeave={() => setHover(null)} onDrop={dropOn(bar)}
    >
      {canEdit && <button type="button" className="ibtn sm" data-start={bar.start} aria-label={`비트 ${bar.slot.from_marker + 1}–${bar.slot.to_marker + 1} 빈 칸`} aria-haspopup="menu" onClick={(e) => props.onSlotMenu(bar, e.currentTarget)}><PlusIcon /></button>}
    </div>
  );
  const renderCell = (box: CellBox) => {
    const left = geo.x(box.start);
    const on = selected === box.id;
    const name = `V${box.track} 빈 칸 ${lengthLabel((box.end - box.start) / fpsValue(geo.fps))}`;
    return (
      <div
        key={box.id} className={`slot-empty cell-box${on ? ' on' : ''}${hover === box.id ? ' over' : ''}${heldClass(box.id)}`} style={{ left, width: geo.x(box.end) - left }} data-cell={box.id}
        onDragOver={(e) => { if (box.empty && accepts(e)) { e.preventDefault(); e.stopPropagation(); setHover(box.id); } }} onDragLeave={() => setHover(null)} onDrop={box.empty ? dropOn(box.cell) : undefined}
      >
        <button type="button" className="cell-body" data-start={box.start} aria-pressed={on} aria-label={name} onPointerDown={down(box.id, 'move')} onKeyDown={confirm(() => props.onSelect(box.id))} />
        {canEdit && <button type="button" className="ibtn sm" aria-label={`${name} 메뉴`} aria-haspopup="menu" onClick={(e) => { props.onSelect(box.id); props.onMenu({ cellId: box.id, anchor: e.currentTarget, pressedTop: e.currentTarget.getBoundingClientRect().top }); }}><PlusIcon /></button>}
        {on && canEdit && edges(box.id)}
      </div>
    );
  };
  const renderItem = (item: Item) => {
    const left = geo.x(item.start); const width = Math.max(4, geo.x(item.end) - left);
    if (item.kind === 'slate') {
      return (
        <button key={item.id} type="button" className={`clip slate${selected === item.id ? ' on' : ''}${heldClass(item.id)}`} style={{ left, width }} data-slate={item.id} data-start={item.start} aria-pressed={selected === item.id} aria-label={`슬레이트 ${lengthLabel((item.end - item.start) / fpsValue(geo.fps))}`} onPointerDown={down(item.id, 'move')} onKeyDown={confirm(() => props.onSelect(item.id))}>
          <span className="clip-t ell"><TextIcon />슬레이트</span><span className="clip-d">{lengthLabel((item.end - item.start) / fpsValue(geo.fps))}</span>
          {selected === item.id && canEdit && edges(item.id)}
        </button>
      );
    }
    const docked = dockOf(geo, item.cut) !== null;
    return (
      <div key={item.id} className={`clip cut${selected === item.id ? ' on' : ''}${heldClass(item.id)}${hover === item.id ? ' covered' : ''}`} style={{ left, width }} data-cut={item.id}
        onDragOver={(e) => { if (docked && accepts(e)) { e.preventDefault(); e.stopPropagation(); setHover(item.id); } }} onDragLeave={() => setHover(null)} onDrop={docked ? dropOn(null, item.cut) : undefined}
      >
        <CutPictures single={thumb(item.cut)} {...strips(item.cut)} />
        <CutSound cut={item.cut} clips={clips} voiced={props.voiced.has(item.cut.media)} map={props.waves.get(item.cut.media)} fps={geo.fps} pxPerFrame={geo.pxPerFrame()} from={near.from - left} to={near.to - left} />
        <button type="button" className="clip-body" data-start={item.start} aria-pressed={selected === item.id} aria-label={`${label(item.cut)} ${lengthLabel((item.end - item.start) / fpsValue(geo.fps))}`} onPointerDown={down(item.id, 'move')} onKeyDown={confirm(() => props.onSelect(item.id))}>
          <span className="clip-t ell">{label(item.cut)}</span><span className="clip-d">{lengthLabel((item.end - item.start) / fpsValue(geo.fps))}</span>
        </button>
        {selected === item.id && canEdit && edges(item.id)}
      </div>
    );
  };

  const renderCue = (lang: string, cue: Cue) => {
    const left = geo.x(cue.seq_in); const on = selectedCue === cue.id;
    return (
      <button key={cue.id} type="button" className={`clip cue row${packed.get(lang)!.rows.get(cue.id)}${on ? ' on' : ''}${heldClass(cue.id)}`} style={{ left, width: Math.max(4, geo.x(cue.seq_out) - left) }}
        data-cue={cue.id} data-start={cue.seq_in} aria-pressed={on} aria-label={cue.text || '빈 자막'} title={cue.text || undefined} onPointerDown={down(cue.id, 'move')}
        onKeyDown={confirm(() => props.onCue(lang, cue))}>
        <span className="ell">{cue.text}</span>
        {on && canEdit && edges(cue.id)}
      </button>
    );
  };
  const textClass = (name: string, lang: string) => `${name} t${packed.get(lang)!.split ? ' split' : ''}`;

  const ghostBox = (box: Target) => <i className={box.block ? 'clip-ghost blocked' : 'clip-ghost'} style={{ left: geo.x(box.seqIn), width: geo.x(box.end) - geo.x(box.seqIn) }} />;
  const ghost = drag.target;
  const ghostOn = (lane: 'video' | 'audio' | 'text', track: number | string) => (ghost && !ghost.fresh && drag.held!.lane === lane && ghost.track === track ? ghostBox(ghost) : null);
  const renderSound = (clip: AudioClip) => {
    const name = mediaName(clip.media);
    const left = geo.x(clip.seq_in); const wave = props.waves.get(clip.media);
    return (
      <button key={clip.id} type="button" className={`clip aud${selected === clip.id ? ' on' : ''}${heldClass(clip.id)}`}
        style={{ left, width: Math.max(4, geo.x(clip.seq_out) - left) }} data-clip={clip.id} data-start={clip.seq_in}
        aria-pressed={selected === clip.id} aria-label={`${name} ${lengthLabel((clip.seq_out - clip.seq_in) / fpsValue(geo.fps))}`} title={name} onPointerDown={down(clip.id, 'move')}
        onKeyDown={confirm(() => props.onSelect(clip.id))}>
        {wave && <Waveform clip={clip} fps={geo.fps} map={wave} pxPerFrame={geo.pxPerFrame()} from={near.from - left} to={near.to - left} />}
        <span className="ell">{name}</span>
        {selected === clip.id && canEdit && edges(clip.id)}
      </button>
    );
  };
  const newVideo = drag.adding?.lane === 'video';
  const newAudio = drag.adding?.lane === 'audio';
  const videoLane = (track: number) => {
    const entries = [
      ...(grid && track === 1 ? geo.bars.filter((bar) => bar.empty).map((bar) => ({ start: bar.start, node: renderSlot(bar) })) : []),
      ...geo.cellsOn(track).filter((box) => !box.bound).map((box) => ({ start: box.start, node: renderCell(box) })),
      ...geo.lane(track).map((item) => ({ start: item.start, node: renderItem(item) })),
    ].sort((a, b) => a.start - b.start);
    const open = !grid && track === 1;
    const covered = geo.lane(track).find((item) => item.id === hover);
    return (
      <div
        key={`v:${track}`} data-track={`V${track}`} role="group" aria-label={`V${track} 트랙`} tabIndex={canEdit ? (entries.length ? -1 : 0) : undefined}
        className={track !== 1 ? 'tl-lane' : !open ? 'tl-lane v1' : `tl-lane v1 free${hover === FREE_LANE ? ' over' : ''}`}
        onDragOver={open ? (e) => { if (accepts(e)) { e.preventDefault(); setHover(FREE_LANE); } } : undefined} onDragLeave={() => setHover(null)} onDrop={open ? dropOn(null) : undefined}
        {...menus(track)}
      >
        {entries.map((entry) => entry.node)}
        {covered && <i className="slot-empty over cover" style={{ left: geo.x(covered.start), width: geo.x(covered.end) - geo.x(covered.start) }} />}
        {ghostOn('video', track)}
      </div>
    );
  };

  return (
    <section ref={scroll} className="tl" aria-label="타임라인" style={newAudio ? { maxHeight: drag.adding!.height } : undefined} onScroll={(e) => chunk(e.currentTarget.scrollLeft)}>
      <div className="tl-body">
        <div
          className="tl-heads"
          onContextMenu={canEdit ? (e) => { e.preventDefault(); openHeadMenu(e.target as HTMLElement, { x: e.clientX, y: e.clientY }); } : undefined}
          onKeyDown={canEdit ? (e) => { if (!isMenuKey(e)) return; e.preventDefault(); openHeadMenu(e.target as HTMLElement, null); } : undefined}
        >
          <span tabIndex={canEdit ? -1 : undefined} className={newVideo ? 'tl-head ruler-head meta fresh' : 'tl-head ruler-head meta'}>{newVideo ? '새 트랙' : grid ? '비트' : '초'}</span>
          {rows.map((row) => (row.kind === 'text' ? (
            <span key={`t:${row.track}`} className={textClass('tl-head', row.track)} data-lang={row.track}>
              <TextIcon /><span>자막 {row.label}</span>
            </span>
          ) : (
            <span key={`${row.kind}:${row.track}`} className={row.kind === 'video' ? 'tl-head' : canEdit ? 'tl-head a adds' : 'tl-head a'} data-track={row.kind === 'video' ? row.label : row.track} data-kind={row.kind === 'video' ? trackKind(grid, row.track) : undefined}
              data-video={row.kind === 'video' ? row.track : undefined} data-audio={row.kind === 'audio' ? row.track : undefined}
              {...(canEdit ? { tabIndex: 0, role: 'group', 'aria-label': `${row.label} 줄 머리` } : {})}>
              {row.kind === 'video' ? <VideoIcon /> : <MusicIcon />}<span className="ell">{row.label}</span>
              {row.kind === 'video' && trackKind(grid, row.track) === 'beat' && <span className="head-kind meta">비트</span>}
              {row.kind === 'audio' && canEdit && <button type="button" className="ibtn sm tl-add" aria-label={`${row.label} 줄에 소리 더하기`} title="소리 더하기" aria-haspopup="menu" onClick={(e) => props.onAddSound(row.track, e.currentTarget)}><PlusIcon /></button>}
            </span>
          )))}
          {newAudio && <span className="tl-head a fresh"><MusicIcon /><span className="ell">새 트랙</span></span>}
        </div>
        <Splitter screen="editor" name="tracks" label="편집 트랙 머리 크기" target=".tl-heads" neighbor=".tl-canvas" variable="--tl-head-w" edge="end" min={64} neighborMin={300} />
        <div ref={canvas} className="tl-canvas" style={{ width: geo.width() }} onPointerMove={drag.move} onPointerUp={drag.up} onPointerCancel={drag.cancel}>
          <div className="tl-ruler"
            onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); props.onScrubStart(); props.onSeek(Math.min(geo.docEnd(), frameOf(e.clientX))); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { e.stopPropagation(); props.onSeek(Math.min(geo.docEnd(), frameOf(e.clientX))); } }}
            onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { e.stopPropagation(); props.onSeek(Math.min(geo.docEnd(), frameOf(e.clientX))); props.onScrubEnd(); } }}
            onPointerCancel={(e) => { e.stopPropagation(); props.onScrubEnd(); }}>
            {marks.map((mark) => (
              <span key={mark.key} className={mark.major ? 'tick major' : 'tick'} style={{ left: mark.x }}>{mark.label && <span className={mark.end ? 'tick-n end' : 'tick-n'}>{mark.label}</span>}</span>
            ))}
            {newVideo && <div className="tl-newtrack" aria-hidden="true">{ghost?.fresh && ghostBox(ghost)}</div>}
          </div>
          {grid && (
            <div className="tl-beat-grid" aria-hidden="true">
              {beatLines(geo, marks).map((mark) => <i key={mark.key} className={mark.major ? 'tl-beat major' : 'tl-beat'} style={{ left: mark.x }} />)}
            </div>
          )}
          {rows.map((row) => {
            if (row.kind === 'text') {
              return (
                <div key={`t:${row.track}`} className={textClass('tl-lane', row.track)} data-lang={row.track} {...menus(null)}>
                  {[...row.cues].sort((a, b) => a.seq_in - b.seq_in).map((cue) => renderCue(row.track, cue))}
                  {ghostOn('text', row.track)}
                </div>
              );
            }
            if (row.kind === 'audio') {
              return (
                <div key={`a:${row.track}`} className="tl-lane a" data-track={row.track} {...menus(null)}>
                  {clips.filter((clip) => clip.track === row.track).sort((a, b) => a.seq_in - b.seq_in).map(renderSound)}
                  {ghostOn('audio', row.track)}
                </div>
              );
            }
            return videoLane(row.track);
          })}
          {newAudio && <div className="tl-lane a tl-newrow" aria-hidden="true"><div className="tl-newtrack" />{ghost?.fresh && ghostBox(ghost)}</div>}
          <i className="tl-playhead" style={{ left: geo.x(frame) }} />
          {ghost?.snapFrame != null && <i className="tl-snap-line" style={{ left: geo.x(ghost.snapFrame) }} />}
        </div>
      </div>
    </section>
  );
}
