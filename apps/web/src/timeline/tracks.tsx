import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type Ref } from 'react';
import { Splitter } from '../ui/splitter';
import { lengthLabel } from '../doc/time';
import type { AudioClip, Cell, Cut, MediaDetail, Slot } from '../doc/types';
import { cuesOf, packRows, type Cue } from '../shorts/local-ops';
import { MusicIcon, PlusIcon, TextIcon, VideoIcon } from '../icons';
import { CutPictures } from './cut-pictures';
import { CutSound } from './cut-sound';
import { dragOf, type DragItem } from './drag';
import { changes, dragTarget, GRAB_PX, resizeTarget, slideTarget, spanEdgeTarget, trimTarget, type DragTarget } from './drag-target';
import { clampZoom, fpsValue, trackKind, type Bar, type CellBox, type Geometry, type Item } from './layout';
import type { MenuAt } from './menus';
import { dockOf } from './replace';
import { beatLines, rulerMarks } from './ruler';
import type { HeadMenuRequest, HeadTrack } from './track-menu';
import { trackRows } from './track-rows';
import { useCutStrips } from './use-cut-strips';
import { useDragScroll, type DragPointer } from './use-drag-scroll';
import type { Waves } from './use-peaks';
import { Waveform } from './waveform-canvas';
import { WHEEL_ZOOM } from './zoom';

type Ghost = Pick<DragTarget, 'track' | 'seqIn' | 'end' | 'fresh' | 'block' | 'snapFrame'>;
export type TimelineHandle = { zoomTo: (zoom: number) => void; fit: () => void };
type ZoomAnchor = { frame: number; view: number };
const RULER_CHUNK_PX = 256;
const FREE_LANE = -1;
const isMenuKey = (event: { key: string; shiftKey: boolean }) => event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
type Gesture = { kind: 'move' | 'slip' | 'in' | 'out'; item: Item; x0: number; y0: number; dx: number; moved: boolean; frame: number; over: number | 'new'; shift: boolean } | null;
type Resize = { cell: Cell; edge: 'in' | 'out'; x0: number; dx: number };
type Slid = { span: AudioClip; lang?: undefined } | { span: Cue; lang: string };
type Slide = (Slid & { edge?: 'in' | 'out'; x0: number; dx: number; moved: boolean }) | null;
export type SlipDrag = { cut: Cut; frames: number };
export type TrackMenuRequest = { anchor: HTMLElement; at?: MenuAt; pressedTop?: number } & ({ cellId: string } | { track: number; frame: number });
export type TrackActions = {
  onSelect: (id: string | null) => void; onSeek: (frame: number) => void; onDrop: (item: DragItem, spot: Bar | Cell | null) => void; onReplace: (item: DragItem, cut: Cut) => void;
  onScrubStart: () => void; onScrubEnd: () => void;
  onMove: (cut: Cut, target: DragTarget) => void; onShort: () => void; onTrim: (cut: Cut, edge: 'in' | 'out', target: { slot: Slot | null; delta: number }) => void;
  onSlotMenu: (bar: Bar, anchor: HTMLElement) => void; onMenu: (request: TrackMenuRequest) => void; onHeadMenu: (request: HeadMenuRequest) => void; onResize: (cell: Cell, next: { seqIn: number; seqOut: number }) => void; onCue: (lang: string, cue: Cue) => void; onRetime: (cue: Cue, next: { seqIn: number; end: number }) => void;
  onSlide: (clip: AudioClip, seqIn: number) => void; onAddSound: (track: string, anchor: HTMLElement) => void;
  onSlipDrag: (slip: SlipDrag | null) => void; onSlip: (slip: SlipDrag) => void;
};
type Props = TrackActions & { geo: Geometry; frame: number; selected: string | null; nudged: string | null; selectedCue: string | null; playing: boolean; thumb: (cut: Cut) => string | null; label: (cut: Cut) => string; mediaName: (id: string) => string; clips: AudioClip[]; canEdit: boolean; room: (cut: Cut) => number | null; handle: Ref<TimelineHandle>; onZoom: (zoom: number) => void; onView: (width: number) => void; detail: (media: string) => MediaDetail | undefined; onStrips: (media: string[]) => void; waves: Waves; voiced: ReadonlySet<string> };

export function Tracks(props: Props) {
  const { geo, frame, selected, nudged, selectedCue, playing, thumb, label, mediaName, clips, canEdit } = props;
  const scroll = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [gesture, setGesture] = useState<Gesture>(null);
  const [resizing, setResizing] = useState<Resize | null>(null);
  const [slide, setSlide] = useState<Slide>(null);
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
    const node = scroll.current; const span = [...clips, ...Object.values(cuesOf(geo.doc)).flat()].find((other) => other.id === nudged); if (!node || !span) return;
    const from = geo.x(span.seq_in); const to = geo.x(span.seq_out);
    const view = node.clientWidth - canvas.current!.offsetLeft; const keep = Math.min(to - from, view / 2);
    node.scrollLeft = Math.min(Math.max(node.scrollLeft, from + keep - view), to - keep);
  }, [nudged, geo]);

  useLayoutEffect(() => {
    if (gesture?.kind !== 'slip') return;
    const pushed = scroll.current!.getBoundingClientRect().top - pinnedTop.current;
    if (pushed) window.scrollBy({ top: pushed, behavior: 'instant' });
  }, [selected]);

  const trimTo = (g: NonNullable<Gesture>) => g.item.kind === 'cut' && (g.kind === 'in' || g.kind === 'out')
    ? trimTarget({ geo, cut: g.item.cut, edge: g.kind, frame: g.frame, playhead: frame, room: props.room(g.item.cut) }) : null;
  const moveTarget = (g: NonNullable<Gesture>): DragTarget | null => g.item.kind === 'cut'
    ? dragTarget({ geo, cut: g.item.cut, dx: g.dx, frame: g.frame, over: g.over, shift: g.shift, playhead: frame, room: props.room(g.item.cut), roomOf: props.room }) : null;

  const frameOf = (clientX: number) => geo.frameAt(clientX - canvas.current!.getBoundingClientRect().left);
  const rowAt = (clientY: number): number | 'new' => {
    const root = canvas.current!;
    if (clientY < root.querySelector('.tl-ruler')!.getBoundingClientRect().bottom) return 'new';
    const lanes = [...root.querySelectorAll<HTMLElement>('.tl-lane:not(.a, .t)')];
    const hit = lanes.find((node) => clientY < node.getBoundingClientRect().bottom) ?? lanes.at(-1)!;
    return Number(hit.dataset.track!.slice(1));
  };
  const slips = (item: Item) => item.kind === 'cut' && props.detail(item.cut.media)?.kind !== 'image' && props.room(item.cut) !== null;
  const down = (kind: 'move' | 'in' | 'out', item: Item) => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); edgeScroll.begin(event);
    const slipping = kind === 'move' && (event.ctrlKey || event.metaKey) && slips(item);
    pinnedTop.current = scroll.current!.getBoundingClientRect().top;
    setGesture({ kind: slipping ? 'slip' : kind, item, x0: event.clientX, y0: event.clientY, dx: 0, moved: kind !== 'move', frame: frameOf(event.clientX), over: item.track, shift: event.shiftKey });
  };
  const slipOf = (g: NonNullable<Gesture>): SlipDrag | null => g.kind === 'slip' && g.moved && g.item.kind === 'cut'
    ? { cut: g.item.cut, frames: -Math.round(g.dx / geo.pxPerFrame()) } : null;
  const resizeTo = (resize: Resize) => {
    const cell = geo.doc.cells.find((other) => other.id === resize.cell.id);
    if (!cell) return null;
    const bound = geo.doc.cuts.find((cut) => cut.cell_id === cell.id);
    const from = resize.edge === 'in' ? cell.seq_in : cell.seq_out;
    return resizeTarget({ geo, cell, edge: resize.edge, frame: from + Math.round(resize.dx / geo.pxPerFrame()), playhead: frame, room: bound ? props.room(bound) : null });
  };
  const downCell = (cell: Cell, edge: 'in' | 'out') => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); edgeScroll.begin(event);
    setResizing({ cell, edge, x0: event.clientX, dx: 0 });
  };
  const downEdge = (edge: 'in' | 'out', item: Extract<Item, { kind: 'cut' }>) => {
    const cell = geo.doc.cells.find((other) => other.id === item.cut.cell_id);
    return cell ? downCell(cell, edge) : down(edge, item);
  };
  const grab = (slid: Slid, edge?: 'in' | 'out') => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); edgeScroll.begin(event);
    setSlide({ ...slid, edge, x0: event.clientX, dx: 0, moved: false });
  };
  const drop = () => { if (gesture?.kind === 'slip') props.onSlipDrag(null); setGesture(null); setResizing(null); setSlide(null); };
  const move = (at: DragPointer) => {
    const scrolledBy = edgeScroll.update(at);
    if (resizing) { setResizing({ ...resizing, dx: at.clientX - resizing.x0 + scrolledBy.x }); return; }
    if (slide) {
      const dx = at.clientX - slide.x0 + scrolledBy.x;
      setSlide({ ...slide, dx, moved: slide.moved || (canEdit && Math.abs(dx) > (slide.edge ? 0 : GRAB_PX)) });
    }
    if (!gesture) return;
    const dx = at.clientX - gesture.x0 + scrolledBy.x;
    const dy = at.clientY - gesture.y0 + scrolledBy.y;
    const far = Math.abs(dx) > GRAB_PX || Math.abs(dy) > GRAB_PX;
    const moved = gesture.moved || (canEdit && far);
    const next = { ...gesture, frame: frameOf(at.clientX), dx, moved, shift: at.shiftKey, over: gesture.kind === 'move' && Math.abs(dy) > GRAB_PX ? rowAt(at.clientY) : gesture.item.track };
    setGesture(next);
    const slipped = slipOf(next);
    if (slipped) props.onSlipDrag(slipped);
  };
  const slideTo = (s: NonNullable<Slide>) => s.edge ? spanEdgeTarget(geo, s.span, s.edge, s.dx, frame, s.lang) : slideTarget(geo, s.span, s.dx, frame, s.lang);
  const up = () => {
    const g = gesture; const s = slide; const r = resizing; drop();
    if (r) {
      const next = resizeTo(r);
      if (next && (next.seqIn !== r.cell.seq_in || next.seqOut !== r.cell.seq_out)) props.onResize(r.cell, next);
      return;
    }
    if (s) {
      if (!s.moved) {
        if (s.edge) return;
        if (s.lang === undefined) props.onSelect(s.span.id); else props.onCue(s.lang, s.span);
        return;
      }
      const next = slideTo(s);
      if (next.seqIn === s.span.seq_in && next.end === s.span.seq_out) return;
      if (s.lang === undefined) props.onSlide(s.span, next.seqIn); else props.onRetime(s.span, next);
      return;
    }
    if (!g) return;
    if (!g.moved) { props.onSelect(g.item.id); return; }
    if (g.item.kind !== 'cut') return;
    const slipped = slipOf(g);
    if (slipped) { if (slipped.frames) props.onSlip(slipped); return; }
    if (g.kind === 'move') {
      const target = moveTarget(g);
      if (target?.block === 'short') props.onShort();
      else if (target && !target.block && changes(g.item.cut, target)) props.onMove(g.item.cut, target);
      return;
    }
    const target = trimTo(g);
    if (target && (g.kind === 'in' || g.kind === 'out')) props.onTrim(g.item.cut, g.kind, { slot: target.slot, delta: target.delta });
  };
  const dragging = gesture !== null || resizing !== null || slide !== null;
  const edgeScroll = useDragScroll(scroll, canvas, dragging && gesture?.kind !== 'slip', canEdit, move);
  useEffect(() => {
    if (!dragging) return;
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopImmediatePropagation(); drop(); } };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [dragging]);
  const resizeGhost = (resize: Resize): Ghost | null => {
    const target = resizeTo(resize);
    return target ? { track: resize.cell.track, seqIn: target.seqIn, end: target.seqOut, fresh: false, block: null, snapFrame: target.snapFrame } : null;
  };
  const ghost: Ghost | null = resizing ? resizeGhost(resizing) : !gesture?.moved || gesture.kind === 'slip' ? null
    : gesture.kind === 'move' ? moveTarget(gesture)
    : (() => { const target = trimTo(gesture); return target ? { track: gesture.item.track, seqIn: target.seqIn, end: target.end, fresh: false, block: null, snapFrame: target.snapFrame } : null; })();
  const sliding = slide?.moved ? { lane: slide.lang === undefined ? `a:${slide.span.track}` : `t:${slide.lang}`, ...slideTo(slide) } : null;
  const snapFrame = ghost?.snapFrame ?? sliding?.snapFrame ?? null;

  const accepts = (event: DragEvent) => dragOf(event) !== null;
  const dropOn = (spot: Bar | Cell | null, filled?: Cut) => (event: DragEvent) => {
    const item = dragOf(event);
    if (!item) return;
    event.preventDefault(); event.stopPropagation(); setHover(null);
    if (filled) props.onReplace(item, filled); else props.onDrop(item, spot);
  };
  const openMenu = (track: number, source: HTMLElement, point: { x: number; y: number } | null) => {
    if (!canEdit) return;
    const box = source.closest<HTMLElement>('[data-cell]');
    const clip = source.closest<HTMLElement>('.clip');
    const lane = source.closest<HTMLElement>('.tl-lane')!;
    const cellId = box?.dataset.cell ?? geo.doc.cuts.find((cut) => cut.id === clip?.dataset.cut)?.cell_id;
    const at = point ? { left: point.x, top: point.y, bottom: point.y } : undefined;
    if (cellId) {
      props.onMenu({ cellId, at, anchor: !box ? clip!.querySelector<HTMLElement>('.clip-body')! : point ? box.querySelector<HTMLElement>('.cell-body')! : source });
    } else if (!point) {
      const row = lane.getBoundingClientRect();
      props.onMenu({ track, frame, anchor: source, at: { left: canvas.current!.getBoundingClientRect().left + geo.x(frame), top: row.top, bottom: row.bottom } });
    } else if (!clip) {
      props.onMenu({ track, frame: frameOf(point.x), anchor: lane, at });
    }
  };

  const openHeadMenu = (source: HTMLElement, point: { x: number; y: number } | null) => {
    const head = source.closest<HTMLElement>('.tl-head');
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
        key={box.id} className={`slot-empty cell-box${on ? ' on' : ''}${hover === box.id ? ' over' : ''}`} style={{ left, width: geo.x(box.end) - left }} data-cell={box.id}
        onDragOver={(e) => { if (box.empty && accepts(e)) { e.preventDefault(); e.stopPropagation(); setHover(box.id); } }} onDragLeave={() => setHover(null)} onDrop={box.empty ? dropOn(box.cell) : undefined}
      >
        <button type="button" className="cell-body" data-start={box.start} aria-pressed={on} aria-label={name} onClick={() => props.onSelect(box.id)} />
        {canEdit && <button type="button" className="ibtn sm" aria-label={`${name} 메뉴`} aria-haspopup="menu" onClick={(e) => { props.onSelect(box.id); props.onMenu({ cellId: box.id, anchor: e.currentTarget, pressedTop: e.currentTarget.getBoundingClientRect().top }); }}><PlusIcon /></button>}
        {on && canEdit && <><span className="edge in" aria-hidden="true" onPointerDown={downCell(box.cell, 'in')} /><span className="edge out" aria-hidden="true" onPointerDown={downCell(box.cell, 'out')} /></>}
      </div>
    );
  };
  const renderItem = (item: Item) => {
    const left = geo.x(item.start); const width = Math.max(4, geo.x(item.end) - left);
    const held = gesture?.moved && gesture.item.id === item.id ? (gesture.kind === 'slip' ? ' slipping' : ' lifted') : '';
    if (item.kind === 'slate') {
      return (
        <button key={item.id} type="button" className={`clip slate${selected === item.id ? ' on' : ''}`} style={{ left, width }} data-slate={item.id} data-start={item.start} aria-pressed={selected === item.id} aria-label={`슬레이트 ${lengthLabel((item.end - item.start) / fpsValue(geo.fps))}`} onClick={() => props.onSelect(item.id)}>
          <span className="clip-t ell"><TextIcon />슬레이트</span><span className="clip-d">{lengthLabel((item.end - item.start) / fpsValue(geo.fps))}</span>
        </button>
      );
    }
    const docked = dockOf(geo, item.cut) !== null;
    return (
      <div key={item.id} className={`clip cut${selected === item.id ? ' on' : ''}${held}${hover === item.id ? ' covered' : ''}`} style={{ left, width }} data-cut={item.id}
        onDragOver={(e) => { if (docked && accepts(e)) { e.preventDefault(); e.stopPropagation(); setHover(item.id); } }} onDragLeave={() => setHover(null)} onDrop={docked ? dropOn(null, item.cut) : undefined}
      >
        <CutPictures single={thumb(item.cut)} {...strips(item.cut)} />
        <CutSound cut={item.cut} clips={clips} voiced={props.voiced.has(item.cut.media)} map={props.waves.get(item.cut.media)} fps={geo.fps} pxPerFrame={geo.pxPerFrame()} from={near.from - left} to={near.to - left} />
        <button type="button" className="clip-body" data-start={item.start} aria-pressed={selected === item.id} aria-label={`${label(item.cut)} ${lengthLabel((item.end - item.start) / fpsValue(geo.fps))}`} onPointerDown={down('move', item)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.onSelect(item.id); } }}>
          <span className="clip-t ell">{label(item.cut)}</span><span className="clip-d">{lengthLabel((item.end - item.start) / fpsValue(geo.fps))}</span>
        </button>
        {selected === item.id && canEdit && <><span className="edge in" aria-hidden="true" onPointerDown={downEdge('in', item)} /><span className="edge out" aria-hidden="true" onPointerDown={downEdge('out', item)} /></>}
      </div>
    );
  };

  const slidClass = (id: string) => (slide?.moved && slide.span.id === id ? ' lifted' : '');
  const renderCue = (lang: string, cue: Cue) => {
    const left = geo.x(cue.seq_in); const on = selectedCue === cue.id; const slid = { span: cue, lang };
    return (
      <button key={cue.id} type="button" className={`clip cue row${packed.get(lang)!.rows.get(cue.id)}${on ? ' on' : ''}${slidClass(cue.id)}`} style={{ left, width: Math.max(4, geo.x(cue.seq_out) - left) }}
        data-cue={cue.id} data-start={cue.seq_in} aria-pressed={on} aria-label={cue.text || '빈 자막'} title={cue.text || undefined} onPointerDown={grab(slid)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.onCue(lang, cue); } }}>
        <span className="ell">{cue.text}</span>
        {on && canEdit && <><span className="edge in" aria-hidden="true" onPointerDown={grab(slid, 'in')} /><span className="edge out" aria-hidden="true" onPointerDown={grab(slid, 'out')} /></>}
      </button>
    );
  };
  const textClass = (name: string, lang: string) => `${name} t${packed.get(lang)!.split ? ' split' : ''}`;

  const ghostBox = (box: Pick<Ghost, 'seqIn' | 'end'> & { block?: Ghost['block'] }) => <i className={box.block ? 'clip-ghost blocked' : 'clip-ghost'} style={{ left: geo.x(box.seqIn), width: geo.x(box.end) - geo.x(box.seqIn) }} />;
  const renderSound = (clip: AudioClip) => {
    const name = mediaName(clip.media);
    const left = geo.x(clip.seq_in); const wave = props.waves.get(clip.media);
    return (
      <button key={clip.id} type="button" className={`clip aud${selected === clip.id ? ' on' : ''}${slidClass(clip.id)}`}
        style={{ left, width: Math.max(4, geo.x(clip.seq_out) - left) }} data-clip={clip.id} data-start={clip.seq_in}
        aria-pressed={selected === clip.id} aria-label={`${name} ${lengthLabel((clip.seq_out - clip.seq_in) / fpsValue(geo.fps))}`} title={name} onPointerDown={grab({ span: clip })}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.onSelect(clip.id); } }}>
        {wave && <Waveform clip={clip} fps={geo.fps} map={wave} pxPerFrame={geo.pxPerFrame()} from={near.from - left} to={near.to - left} />}
        <span className="ell">{name}</span>
      </button>
    );
  };
  const newTrackBand = !!gesture?.moved && gesture.kind === 'move' && gesture.item.kind === 'cut';
  const ghostOn = (track: number) => ghost && !ghost.fresh && ghost.track === track ? ghostBox(ghost) : null;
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
        onContextMenu={(e) => { e.preventDefault(); openMenu(track, e.target as HTMLElement, { x: e.clientX, y: e.clientY }); }}
        onKeyDown={(e) => { if (!isMenuKey(e)) return; e.preventDefault(); openMenu(track, e.target as HTMLElement, null); }}
      >
        {entries.map((entry) => entry.node)}
        {covered && <i className="slot-empty over cover" style={{ left: geo.x(covered.start), width: geo.x(covered.end) - geo.x(covered.start) }} />}
        {ghostOn(track)}
      </div>
    );
  };

  return (
    <section ref={scroll} className="tl" aria-label="타임라인" onScroll={(e) => chunk(e.currentTarget.scrollLeft)}>
      <div className="tl-body">
        <div
          className="tl-heads"
          onContextMenu={canEdit ? (e) => { e.preventDefault(); openHeadMenu(e.target as HTMLElement, { x: e.clientX, y: e.clientY }); } : undefined}
          onKeyDown={canEdit ? (e) => { if (!isMenuKey(e)) return; e.preventDefault(); openHeadMenu(e.target as HTMLElement, null); } : undefined}
        >
          <span tabIndex={canEdit ? -1 : undefined} className={newTrackBand ? 'tl-head ruler-head meta fresh' : 'tl-head ruler-head meta'}>{newTrackBand ? '새 트랙' : grid ? '비트' : '초'}</span>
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
        </div>
        <Splitter screen="editor" name="tracks" label="편집 트랙 머리 크기" target=".tl-heads" neighbor=".tl-canvas" variable="--tl-head-w" edge="end" min={64} neighborMin={300} />
        <div ref={canvas} className="tl-canvas" style={{ width: geo.width() }} onPointerMove={move} onPointerUp={up} onPointerCancel={drop}>
          <div className="tl-ruler"
            onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); props.onScrubStart(); props.onSeek(Math.min(geo.docEnd(), frameOf(e.clientX))); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { e.stopPropagation(); props.onSeek(Math.min(geo.docEnd(), frameOf(e.clientX))); } }}
            onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { e.stopPropagation(); props.onSeek(Math.min(geo.docEnd(), frameOf(e.clientX))); props.onScrubEnd(); } }}
            onPointerCancel={(e) => { e.stopPropagation(); props.onScrubEnd(); }}>
            {marks.map((mark) => (
              <span key={mark.key} className={mark.major ? 'tick major' : 'tick'} style={{ left: mark.x }}>{mark.label && <span className={mark.end ? 'tick-n end' : 'tick-n'}>{mark.label}</span>}</span>
            ))}
            {newTrackBand && <div className="tl-newtrack" aria-hidden="true">{ghost?.fresh && ghostBox(ghost)}</div>}
          </div>
          {grid && (
            <div className="tl-beat-grid" aria-hidden="true">
              {beatLines(geo, marks).map((mark) => <i key={mark.key} className={mark.major ? 'tl-beat major' : 'tl-beat'} style={{ left: mark.x }} />)}
            </div>
          )}
          {rows.map((row) => {
            if (row.kind === 'text') {
              return (
                <div key={`t:${row.track}`} className={textClass('tl-lane', row.track)} data-lang={row.track}>
                  {[...row.cues].sort((a, b) => a.seq_in - b.seq_in).map((cue) => renderCue(row.track, cue))}
                  {sliding?.lane === `t:${row.track}` && ghostBox(sliding)}
                </div>
              );
            }
            if (row.kind === 'audio') {
              return (
                <div key={`a:${row.track}`} className="tl-lane a" data-track={row.track}>
                  {clips.filter((clip) => clip.track === row.track).sort((a, b) => a.seq_in - b.seq_in).map(renderSound)}
                  {sliding?.lane === `a:${row.track}` && ghostBox(sliding)}
                </div>
              );
            }
            return videoLane(row.track);
          })}
          <i className="tl-playhead" style={{ left: geo.x(frame) }} />
          {snapFrame != null && <i className="tl-snap-line" style={{ left: geo.x(snapFrame) }} />}
        </div>
      </div>
    </section>
  );
}
