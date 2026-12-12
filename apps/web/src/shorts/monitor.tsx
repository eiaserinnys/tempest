import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from 'react';
import type { Media } from '../api';
import { clock } from '../doc/time';
import type { Cut, EditDoc, MediaDetail } from '../doc/types';
import { PauseGlyph, PlayGlyph, SkipBackIcon, SkipNextIcon, VideoIcon } from '../icons';
import { useRadioGroup } from '../screens/radio';
import { fpsValue, markAlpha, type Geometry } from '../timeline/layout';
import { Preview, type PreviewControls, type Source } from '../timeline/preview';
import { TextLayer } from '../timeline/text-layer';
import { panelBoxes } from './layouts';
import { numberedCuts } from './local-ops';

type Point = [number, number];
export type Centering = { id: string; pos: Point } | null;
type Props = {
  previewRef: Ref<PreviewControls>; notice: ReactNode; head: ReactNode; sourceView: ((clockSlot: HTMLElement | null) => ReactNode) | null;
  doc: EditDoc; geo: Geometry; frame: number; playing: boolean; sources: Map<string, Source & { alpha: boolean }>; details: Map<string, MediaDetail>;
  media: Media[]; library: ReadonlySet<string>; selected: Cut | null; refreshDetail: (id: string) => Promise<MediaDetail | null>;
  lang: string; langs: string[]; onLang: (lang: string) => void; mask: boolean; onMask: (on: boolean) => void; label: (cut: Cut) => string;
  onFrame: (frame: number) => void; onStop: () => void; onPlay: () => void; onJump: (dir: 1 | -1) => void; onPos: (cut: Cut, pos: Point) => void; canEdit: boolean;
  centering: Centering; onCentering: (next: Centering) => void;
};

const clamp = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
const STEP: Record<string, Point> = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] };

export function Monitor(p: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const [clockSlot, setClockSlot] = useState<HTMLElement | null>(null);
  const langRadio = useRadioGroup(p.langs, p.lang, p.onLang);
  const item = p.geo.mainItemAt(p.frame);
  const drawn = item?.kind === 'cut' ? item.cut : null;
  const cut = p.selected && p.selected.seq_in <= p.frame && p.frame < p.selected.seq_out ? p.selected : drawn;
  const number = numberedCuts(p.doc).find((entry) => entry.cut.id === cut?.id)?.number;
  const drag = cut && p.centering?.id === cut.id ? p.centering.pos : null;
  const posOf = (target: Cut | null): Point => (target && p.centering?.id === target.id ? p.centering.pos : target?.motion.pos ?? [0.5, 0.5]);
  const pos = posOf(cut);
  const drawnPos = posOf(drawn);
  const box = drawn ? panelBoxes(drawn, p.doc.sequence)[0] : null;
  const pointAt = (event: PointerEvent) => {
    const rect = stage.current!.getBoundingClientRect();
    return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)] as Point;
  };
  const keys = (event: KeyboardEvent) => {
    const step = STEP[event.key];
    if (!step || !cut) return;
    event.preventDefault();
    p.onPos(cut, [clamp(pos[0] + step[0] * (event.shiftKey ? 10 : 1)), clamp(pos[1] + step[1] * (event.shiftKey ? 10 : 1))]);
  };
  const style = {
    '--px': `${box?.left ?? 0}%`, '--py': `${box?.top ?? 0}%`, '--pw': `${box?.width ?? 100}%`, '--ph': `${box?.height ?? 100}%`, '--ox': `${drawnPos[0] * 100}%`, '--oy': `${drawnPos[1] * 100}%`, '--seq-ratio': p.doc.sequence.w / p.doc.sequence.h,
  } as CSSProperties;
  const end = Math.max(p.geo.docEnd(), 1);
  const layers = useMemo(() => {
    const marked = markAlpha(p.geo.all, p.sources);
    const moving = p.centering;
    if (!moving) return marked;
    return marked.map((layer) => (layer.kind === 'cut' && layer.id === moving.id ? { ...layer, cut: { ...layer.cut, motion: { ...layer.cut.motion, pos: moving.pos } } } : layer));
  }, [p.geo, p.sources, p.centering]);
  return (
    <section className="panel mon" aria-label="미리보기">
      <div className="mon-top">
        {p.head}
        <span className="mon-hold" hidden={p.sourceView !== null}>
        <span className="seg" role="radiogroup" aria-label="미리보기 언어">
          {p.langs.map((lang) => <button key={lang} type="button" className={lang === p.lang ? 'on' : undefined} {...langRadio(lang)}>{lang}</button>)}
        </span>
        <button type="button" className={p.mask ? 'chip on' : 'chip'} aria-pressed={p.mask} onClick={() => p.onMask(!p.mask)}>플랫폼 가림</button>
        <span className="sp" />
        {cut && <span className="meta ell mon-cut">컷 {number}<span className="sep" aria-hidden="true" />{p.label(cut)}</span>}
        <span className="tc">{clock(p.frame / fpsValue(p.doc.sequence.fps), 2)}</span>
        </span>
        <span ref={setClockSlot} className="src-clock" hidden={p.sourceView === null} />
      </div>
      {p.notice}
      <div className="mon-hold" hidden={p.sourceView !== null}>
      <div className="vstage-wrap">
        <div ref={stage} className="vstage" style={style} data-flip={box?.flip ? 'true' : undefined}>
          <Preview ref={p.previewRef} items={layers} sequence={p.doc.sequence} frame={p.frame} playing={p.playing} fps={p.doc.sequence.fps} sources={p.sources} lang={p.lang} end={end} audio={p.doc.audio} details={p.details} refreshDetail={p.refreshDetail} onFrame={p.onFrame} onStop={p.onStop}>
            <TextLayer doc={p.doc} lang={p.lang} frame={p.frame} media={p.media} library={p.library} />
          </Preview>
          {p.mask && <><span className="ui-hide side" aria-hidden="true" /><span className="ui-hide foot" aria-hidden="true" /></>}
          {cut && p.canEdit && !p.playing && (
            <>
              <span className="center-h" style={{ left: `${pos[0] * 100}%` }} aria-hidden="true" />
              <button type="button" className="knob" style={{ left: `${pos[0] * 100}%`, top: `${pos[1] * 100}%` }} aria-label="중심 옮기기" title="끌거나 화살표로 중심 옮기기"
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); p.onCentering({ id: cut.id, pos: pointAt(e) }); }}
                onPointerMove={(e) => { if (drag) p.onCentering({ id: cut.id, pos: pointAt(e) }); }}
                onPointerUp={(e) => { if (drag) p.onPos(cut, pointAt(e)); p.onCentering(null); }}
                onPointerCancel={() => p.onCentering(null)} onKeyDown={keys} />
            </>
          )}
          {!p.geo.itemAt(p.frame) && <div className="vempty"><VideoIcon large /></div>}
        </div>
      </div>
      <div className="transport">
        <button type="button" className="ibtn solid" aria-label="앞 컷" title="앞 컷" onClick={() => p.onJump(-1)}><SkipBackIcon /></button>
        <button type="button" className="ibtn solid big" aria-label={p.playing ? '멈춤' : '재생'} title={p.playing ? '멈춤' : '재생'} disabled={p.geo.docEnd() === 0} onClick={p.onPlay}>{p.playing ? <PauseGlyph /> : <PlayGlyph />}</button>
        <button type="button" className="ibtn solid" aria-label="다음 컷" title="다음 컷" onClick={() => p.onJump(1)}><SkipNextIcon /></button>
      </div>
      </div>
      {p.sourceView?.(clockSlot)}
    </section>
  );
}
