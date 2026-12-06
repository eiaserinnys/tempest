import { useState, type DragEvent, type HTMLAttributes, type PointerEvent, type ReactNode } from 'react';
import { Splitter } from '../ui/splitter';
import { clock } from '../doc/time';
import type { Cut, EditDoc } from '../doc/types';
import { MusicIcon, TextIcon, VideoIcon } from '../icons';
import { dragOf, type DragItem } from '../timeline/drag';
import { fpsValue, type Geometry } from '../timeline/layout';
import { dropPlan } from '../timeline/ops';
import { cuesOf, isTitle, type Cue } from './local-ops';
import { trackKind } from './summary';

type Props = {
  doc: EditDoc; geo: Geometry; frame: number; lang: string; langs: string[]; selectedCut: string | null; selectedCue: string | null; snap: boolean; onSnap: (on: boolean) => void;
  onSeek: (frame: number) => void; onCut: (cut: Cut) => void; onCue: (lang: string, cue: Cue) => void; marks: (key: string) => string; label: (cut: Cut) => string;
  onScrubStart: () => void; onScrubEnd: () => void; dragLength: number | null; onDrop: (item: DragItem, frame: number) => void;
};

export function lengthOf(doc: EditDoc, geo: Geometry) {
  const cues = Object.values(cuesOf(doc)).flat();
  return Math.max(geo.end(), ...cues.map((cue) => cue.seq_out), ...doc.audio.clips.map((clip) => clip.seq_out), 0);
}

type LaneProps = { head: string; icon: ReactNode; split?: boolean; over?: boolean; drop?: HTMLAttributes<HTMLDivElement>; children: ReactNode };

function Lane({ head, icon, split, over, drop, children }: LaneProps) {
  const name = `lane${split ? ' split' : ''}${over ? ' over' : ''}`;
  return <><div className={split ? 'lh split' : 'lh'}>{icon}<span className="ell">{head}</span></div><div className={name} {...drop}>{children}</div></>;
}

function packRows(cues: Cue[]) {
  const rows = new Map<string, number>(); const ends = [0, 0];
  for (const cue of [...cues].sort((a, b) => a.seq_in - b.seq_in)) {
    const row = cue.seq_in >= ends[0] ? 0 : 1;
    rows.set(cue.id, row); ends[row] = Math.max(ends[row], cue.seq_out);
  }
  return { rows, split: [...rows.values()].includes(1) };
}

export function Lanes(p: Props) {
  const fps = fpsValue(p.doc.sequence.fps);
  const outFps = fpsValue(p.doc.sequence.out_fps);
  const length = lengthOf(p.doc, p.geo);
  const total = Math.max(length, Math.round(fps * 10));
  const at = (frame: number) => `${(frame / total) * 100}%`;
  const span = (from: number, to: number) => ({ left: at(from), width: at(to - from) });
  const step = total / fps > 40 ? 10 : 5;
  const ticks = Array.from({ length: Math.floor(total / fps / step) + 1 }, (_, i) => i * step).filter((t) => t * fps <= total * 0.92);
  const cues = cuesOf(p.doc);
  const bounds = [...new Set(p.geo.items.flatMap((item) => [item.start, item.end]))];
  const seek = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const frame = Math.round(((event.clientX - rect.left) / rect.width) * total);
    const near = p.snap ? bounds.find((b) => Math.abs(b - frame) <= fps / 4) : undefined;
    p.onSeek(Math.max(0, Math.min(length, near ?? frame)));
  };
  const [over, setOver] = useState<number | null>(null);
  const dropFrame = (event: DragEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const frame = Math.max(0, Math.round(((event.clientX - rect.left) / rect.width) * total));
    return (p.snap ? bounds.find((b) => Math.abs(b - frame) <= fps / 4) : undefined) ?? frame;
  };
  const plan = over !== null && p.dragLength !== null ? dropPlan(p.geo, over, p.dragLength) : null;
  const ghost = plan?.start ?? null;
  const pushed = (start: number) => (plan?.push && start >= plan.start ? p.dragLength! : 0);
  const accepts = (event: DragEvent) => dragOf(event) !== null && p.dragLength !== null;
  const drop: HTMLAttributes<HTMLDivElement> = {
    onDragOver: (event) => { if (accepts(event)) { event.preventDefault(); setOver(dropFrame(event)); } },
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); },
    onDrop: (event) => { const item = dragOf(event); if (!item || p.dragLength === null) return; event.preventDefault(); setOver(null); p.onDrop(item, dropFrame(event)); },
  };
  const cueLane = (head: string, lang: string, list: Cue[]) => {
    const { rows, split } = packRows(list);
    return <Lane key={head} head={head} icon={<TextIcon />} split={split}>{list.map((cue) => cueClip(lang, cue, rows.get(cue.id) ?? 0))}</Lane>;
  };
  const cueClip = (lang: string, cue: Cue, row: number) => (
    <button key={cue.id} type="button" className={`clip cue row${row}${cue.id === p.selectedCue ? ' on' : ''}${p.marks(`text:${cue.id}`)}`} style={span(cue.seq_in, cue.seq_out)} title={cue.text} onClick={() => p.onCue(lang, cue)}>
      <span className="cl">{cue.text}</span>
    </button>
  );
  const sound = (kind: string) => p.doc.audio.clips.filter((clip) => trackKind(p.doc, clip.track) === kind).map((clip) => (
    <span key={clip.id} className={`clip aud${p.marks(`clip:${clip.id}`)}`} style={span(clip.seq_in, clip.seq_out)}><span className="cl">{clip.atempo !== 1 ? `배속 ${clip.atempo}×` : ''}</span></span>
  ));
  return (
    <section className="panel short-tl" aria-label="타임라인">
      <div className="tl-bar">
        <button type="button" className={p.snap ? 'chip on' : 'chip'} aria-pressed={p.snap} onClick={() => p.onSnap(!p.snap)}>컷 경계에 붙기</button>
        <span className="vsep" />
        <span className="meta ell">{clock(p.frame / fps, 2)} / {clock(length / fps, 2)}<span className="sep" aria-hidden="true" />{Math.ceil((length * outFps) / fps)}프레임</span>
      </div>
      <div className="stl">
        <Splitter screen="shorts" name="tracks" label="숏츠 트랙 머리 크기" target=".lh" neighbor=".lane" variable="--tl-head-w" edge="end" min={64} neighborMin={300} />
        <div className="lh ruler">{Math.round(outFps * 100) / 100} fps</div>
        <div className="lane ruler" onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); p.onScrubStart(); seek(e); }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e); }}
          onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { seek(e); p.onScrubEnd(); } }} onPointerCancel={p.onScrubEnd}>
          {ticks.map((t) => <span key={t} className="rk" style={{ left: at(t * fps) }}>{t}초</span>)}
        </div>
        <Lane head="영상" icon={<VideoIcon />} over={ghost !== null} drop={drop}>
          {p.geo.items.map((item) => item.kind === 'cut' && (
            <button key={item.id} type="button" className={`clip v${item.id === p.selectedCut ? ' on' : ''}${p.marks(`cut:${item.id}`)}`} style={span(item.start + pushed(item.start), item.end + pushed(item.start))} title={p.label(item.cut)} onClick={() => p.onCut(item.cut)}>
              <span className="cl">{p.label(item.cut)}</span>
            </button>
          ))}
          {ghost !== null && <i className="clip-ghost" style={span(Math.min(ghost, total), Math.min(ghost + p.dragLength!, total))} aria-hidden="true" />}
        </Lane>
        {cueLane('상단 제목', p.lang, (cues[p.lang] ?? []).filter((cue) => isTitle(p.doc, cue)))}
        {p.langs.map((lang) => cueLane(`자막 ${lang}`, lang, (cues[lang] ?? []).filter((cue) => !isTitle(p.doc, cue))))}
        <Lane head="내레이션" icon={<MusicIcon />}>{sound('narration')}</Lane>
        <Lane head="음악" icon={<MusicIcon />}>{sound('music')}</Lane>
        <span className="playhead" style={{ left: `calc(var(--tl-head-w) + (100% - var(--tl-head-w)) * ${p.frame / total})` }} aria-hidden="true" />
      </div>
    </section>
  );
}
