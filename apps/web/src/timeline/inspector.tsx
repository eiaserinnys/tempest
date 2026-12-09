import { useEffect, useRef, useState, type ReactNode } from 'react';
import { lengthLabel, subT, toFrames } from '../doc/time';
import type { AudioClip, Cell, Cut, Edit, Op, Outcome, Rational, Scene, Slate } from '../doc/types';
import { BackIcon, CheckIcon, CopyIcon, LockIcon, MergeIcon, NextIcon, TrashIcon, UnlinkIcon, VideoIcon, WarnIcon } from '../icons';
import { Kbd, Switch } from '../ui/controls';
import { TimeField } from '../ui/num-field';
import { SliderField } from '../ui/slider';
import { useCopy } from '../ui/use-copy';
import type { cutEdges } from './element-kinds';
import { fpsValue, slotLabel } from './layout';
import { decibel, onCut, setAudio, setDissolve, setMotion, setOpacity, setSpeed, SOURCE_SOUND } from './ops';
import { sourceRangeLabel, sourceRangeText } from './source-range';
import { splitSound } from './split-sound';
import { setSyncLevel, syncSounds } from './sync-sound';

type Commit = (field: string, edit: Edit, idle?: boolean) => Promise<Outcome>;
type CutProps = { cut: Cut; scene: Scene | undefined; mediaName: string; thumb: string | null; fps: Rational; clips: AudioClip[]; sound: boolean; canEdit: boolean; track: ReactNode; edges: ReturnType<typeof cutEdges>; onSlip: (frames: number) => void; onEdit: Commit; onLive: (edit: Edit | null) => void; onRemove: () => void };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const tidy = (value: number) => String(Math.round(value * 100) / 100);
const hundredth = (value: number) => Math.round(value * 100) / 100;
const percent = (value: number) => String(Math.round(value * 100));

export function slipLabel(srcIn: Rational, scene: Pick<Scene, 'in_t'> | undefined, fps: Rational) {
  if (!scene) return `${toFrames(srcIn, fps)}f`;
  const offset = toFrames(subT(srcIn, scene.in_t), fps);
  return `${offset > 0 ? '+' : ''}${offset}f`;
}

function SourceFile({ cut, mediaName }: Pick<CutProps, 'cut' | 'mediaName'>) {
  const { copied, failed, copy } = useCopy();
  return (
    <span className="insp-file">
      <span className="meta ell selectable">{mediaName}</span>
      <span className="row">
        <span className="meta selectable">원본 구간 {sourceRangeLabel(cut)}</span>
        <button type="button" className="ibtn sm" aria-label="원본 구간 복사" title="원본 구간 복사" onClick={() => copy(sourceRangeText(mediaName, cut))}>{copied ? <CheckIcon /> : failed ? <WarnIcon /> : <CopyIcon />}</button>
      </span>
      <span className="sr-only" role="status" aria-live="polite">{copied ? '복사했어요' : failed ? '복사 못 했어요' : ''}</span>
    </span>
  );
}

export function CutInspector({ cut, scene, mediaName, thumb, fps, clips, sound, canEdit, track, edges, onSlip, onEdit, onLive, onRemove }: CutProps) {
  const rate = fpsValue(fps);
  const frames = cut.seq_out - cut.seq_in;
  const seconds = (count: number) => tidy(count / rate);
  const dissolve = (value: number) => clamp(Math.round(value), 0, frames);
  const ratio = (value: number) => clamp(hundredth(value), 0, 1);
  const opacity = (value: number) => clamp(hundredth(value), 0, 1);
  const scale = (value: number) => clamp(hundredth(value), 0.01, 4);
  const speed = (value: number) => clamp(hundredth(value), 0.1, 16);
  const own = (build: (now: Cut, value: number) => Op) => (value: number) => onCut(cut.id, (now) => build(now, value));
  const moveTo = (axis: 0 | 1) => own((now, value) => { const pos: [number, number] = [...now.motion.pos]; pos[axis] = value; return setMotion(now, { pos }); });
  const bind = (field: string, edit: (value: number) => Edit) => ({
    disabled: !canEdit,
    onLive: (value: number | null) => onLive(value === null ? null : edit(value)),
    onCommit: (value: number, idle?: boolean) => onEdit(field, edit(value), idle),
  });
  const synced = syncSounds(cut, clips, fps);
  const linked = cut.audio ? [] : synced;
  const splittable = Boolean(cut.audio) && sound && !synced.length;
  const level = cut.audio ? cut.audio.level_db : linked[0]?.level_db ?? 0;
  const volume = linked.length
    ? bind('sync-level', (value) => setSyncLevel(cut.id, value, fps))
    : bind('audio', own((now, value) => setAudio(now, { level_db: value })));
  const edgeField = (label: string, field: string, edge: 'in' | 'out', value: number) => (
    <TimeField label={label} value={value} show={String} parse={edges.fit(edge)} fit={edges.fit(edge)} unit="f" disabled={!canEdit} onCommit={(next, idle) => onEdit(field, edges.edit(edge, next), idle)} />
  );
  const volumeKnob = useRef<HTMLDivElement>(null);
  const switching = useRef(false);
  const switchSound = (on: boolean) => {
    if (switching.current) return;
    switching.current = true;
    if (!on && syncSounds(cut, clips, fps).length) volumeKnob.current?.focus();
    void onEdit('audio', onCut(cut.id, (now) => setAudio(now, on ? SOURCE_SOUND : null))).finally(() => { switching.current = false; });
  };
  const split = () => {
    volumeKnob.current?.focus();
    void onEdit('split-sound', splitSound(cut.id));
  };
  return (
    <aside className="panel insp ctl" aria-label="고른 컷">
      <div className="insp-head">
        <h2 className="panel-title ell selectable">{scene?.label ?? mediaName}</h2>
        {canEdit && <button type="button" className="ibtn" aria-label="컷 빼기" title="빼기" onClick={onRemove}><TrashIcon /></button>}
      </div>
      <div className="insp-src">
        {thumb ? <img src={thumb} alt="" /> : <span className="thumb-blank"><VideoIcon /></span>}
        <SourceFile key={cut.id} cut={cut} mediaName={mediaName} />
      </div>
      <dl className="facts">
        <dt>{cut.slot || cut.cell_id ? '칸' : '길이'}</dt><dd className="row">{cut.slot && <>{slotLabel(cut.slot)}<span className="sep" aria-hidden="true" /></>}{lengthLabel(frames / rate)}{cut.slot && <LockIcon />}</dd>
        <dt>트랙</dt><dd>{track}</dd>
        <dt>시작</dt><dd>{edgeField('시작', 'start', 'in', cut.seq_in)}</dd>
        <dt>끝</dt><dd>{edgeField('끝', 'end', 'out', cut.seq_out)}</dd>
        <dt>슬립</dt>
        <dd className="row">
          <span className="stepper">
            <button type="button" className="ibtn sm" aria-label="1프레임 앞으로 슬립" title="1프레임 앞, Shift 10프레임" disabled={!canEdit} onClick={(e) => onSlip(e.shiftKey ? -10 : -1)}><BackIcon /></button>
            <span className="step-v" aria-live="polite">{slipLabel(cut.src_in_t, scene, fps)}</span>
            <button type="button" className="ibtn sm" aria-label="1프레임 뒤로 슬립" title="1프레임 뒤, Shift 10프레임" disabled={!canEdit} onClick={(e) => onSlip(e.shiftKey ? 10 : 1)}><NextIcon /></button>
          </span>
          <span className="meta keys"><Kbd>,</Kbd><Kbd>.</Kbd></span>
        </dd>
        <dt>디졸브 인</dt><dd><SliderField label="디졸브 인" value={cut.dissolve_in} min={0} max={frames} initial={0} show={seconds} parse={(t) => dissolve(t * rate)} fit={dissolve} unit="초" step={1} {...bind('dissolve-in', own((now, value) => setDissolve(now, { dissolve_in: value })))} /></dd>
        <dt>디졸브 아웃</dt><dd><SliderField label="디졸브 아웃" value={cut.dissolve_out} min={0} max={frames} initial={0} show={seconds} parse={(t) => dissolve(t * rate)} fit={dissolve} unit="초" step={1} {...bind('dissolve-out', own((now, value) => setDissolve(now, { dissolve_out: value })))} /></dd>
        <dt>불투명도</dt><dd><SliderField label="불투명도" value={cut.opacity} min={0} max={1} initial={1} show={percent} parse={(t) => opacity(Math.round(t) / 100)} fit={opacity} unit="%" step={0.01} {...bind('opacity', own(setOpacity))} /></dd>
        <dt>크기</dt><dd><SliderField label="크기" value={cut.motion.scale} min={0.01} max={4} initial={1} show={percent} parse={(t) => scale(Math.round(t) / 100)} fit={scale} unit="%" step={0.01} {...bind('scale', own((now, value) => setMotion(now, { scale: value })))} /></dd>
        <dt>위치 가로</dt><dd><SliderField label="위치 가로" value={cut.motion.pos[0]} min={0} max={1} initial={0.5} show={(v) => v.toFixed(2)} parse={ratio} fit={ratio} step={0.01} {...bind('pos-x', moveTo(0))} /></dd>
        <dt>위치 세로</dt><dd><SliderField label="위치 세로" value={cut.motion.pos[1]} min={0} max={1} initial={0.5} show={(v) => v.toFixed(2)} parse={ratio} fit={ratio} step={0.01} {...bind('pos-y', moveTo(1))} /></dd>
        <dt>배속</dt><dd><SliderField log label="배속" value={cut.speed} min={0.1} max={16} initial={1} show={tidy} parse={speed} fit={speed} unit="×" step={0.1} {...bind('speed', own(setSpeed))} /></dd>
        {!linked.length && <>
          <dt>원본 소리</dt>
          <dd className="row insp-sound">
            {splittable && <button type="button" className="ibtn sm" aria-label="소리 분리" title="소리 분리" disabled={!canEdit} onClick={split}><UnlinkIcon /></button>}
            <Switch bare label="원본 소리" checked={Boolean(cut.audio)} disabled={!canEdit || (!sound && !cut.audio)} title={sound || cut.audio ? undefined : '원본에 소리가 없어요'} onChange={switchSound} />
          </dd>
        </>}
        <dt>음량</dt><dd><SliderField knob={volumeKnob} label="원본 소리 음량" value={level} min={-60} max={12} initial={0} show={tidy} parse={decibel} fit={decibel} unit="dB" step={1} signed {...volume} disabled={!canEdit || (!cut.audio && !linked.length)} /></dd>
      </dl>
    </aside>
  );
}

type SlateProps = { slate: Slate; fps: Rational; lengthFrames: number; langs: string[]; canEdit: boolean; onText: (lang: string, value: string) => void; onRemove: () => void };

function TextField({ lang, value, disabled, onSave }: { lang: string; value: string; disabled: boolean; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const save = () => { if (draft !== value) onSave(draft); };
  return (
    <label className="field">
      <span className="field-l">{lang}</span>
      <span className="input"><input aria-label={`슬레이트 글자 ${lang}`} value={draft} disabled={disabled} onChange={(e) => setDraft(e.target.value)} onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } if (e.key === 'Escape') { setDraft(value); (e.target as HTMLInputElement).blur(); } }} /></span>
    </label>
  );
}

export function SlateInspector({ slate, fps, lengthFrames, langs, canEdit, onText, onRemove }: SlateProps) {
  return (
    <aside className="panel insp" aria-label="고른 슬레이트">
      <div className="insp-head">
        <h2 className="panel-title">슬레이트</h2>
        {canEdit && <button type="button" className="ibtn" aria-label="슬레이트 빼기" title="빼기" onClick={onRemove}><TrashIcon /></button>}
      </div>
      <dl className="facts">
        <dt>칸</dt><dd className="row">{slotLabel(slate.slot)}<span className="sep" aria-hidden="true" />{lengthLabel(lengthFrames / fpsValue(fps))}<LockIcon /></dd>
        <dt>배경</dt><dd>검정</dd>
      </dl>
      <div className="stack">
        {langs.map((lang) => <TextField key={lang} lang={lang} value={slate.text[lang] ?? ''} disabled={!canEdit} onSave={(value) => onText(lang, value)} />)}
      </div>
    </aside>
  );
}

type CellProps = {
  cell: Cell; fps: Rational; canEdit: boolean; limit: (edge: 'in' | 'out', frame: number) => number;
  onResize: (next: { seq_in?: number; seq_out?: number }, idle?: boolean) => Promise<Outcome>; onSplit: (parts: 2 | 3 | 4) => void; onMerge: (() => void) | null; onRemove: () => void;
};

export function CellInspector({ cell, fps, canEdit, limit, onResize, onSplit, onMerge, onRemove }: CellProps) {
  const rate = fpsValue(fps);
  const seconds = (count: number) => tidy(count / rate);
  const frames = (text: number) => Math.round(text * rate);
  const length = cell.seq_out - cell.seq_in;
  const start = (frame: number) => limit('in', frame);
  const end = (frame: number) => limit('out', frame);
  const span = (count: number) => limit('out', cell.seq_in + count) - cell.seq_in;
  return (
    <aside className="panel insp ctl" aria-label="고른 칸">
      <div className="insp-head">
        <h2 className="panel-title ell">V{cell.track} 빈 칸</h2>
        {canEdit && <button type="button" className="ibtn" aria-label="칸 지우기" title="지우기" onClick={onRemove}><TrashIcon /></button>}
      </div>
      <dl className="facts">
        <dt>시작</dt><dd><TimeField label="시작" value={cell.seq_in} show={seconds} parse={(t) => start(frames(t))} fit={start} unit="초" disabled={!canEdit} onCommit={(value, idle) => onResize({ seq_in: value }, idle)} /></dd>
        <dt>끝</dt><dd><TimeField label="끝" value={cell.seq_out} show={seconds} parse={(t) => end(frames(t))} fit={end} unit="초" disabled={!canEdit} onCommit={(value, idle) => onResize({ seq_out: value }, idle)} /></dd>
        <dt>길이</dt><dd><TimeField label="길이" value={length} show={seconds} parse={(t) => span(frames(t))} fit={span} unit="초" disabled={!canEdit} onCommit={(value, idle) => onResize({ seq_out: cell.seq_in + value }, idle)} /></dd>
        {canEdit && <>
          <dt>나누기</dt>
          <dd className="row">
            {([2, 3, 4] as const).map((parts) => <button key={parts} type="button" className="btn sm" aria-label={`${parts}칸으로 나누기`} aria-disabled={length < parts} onClick={() => { if (length >= parts) onSplit(parts); }}>{parts}칸</button>)}
          </dd>
        </>}
      </dl>
      {canEdit && onMerge && <div className="row"><button type="button" className="btn" onClick={onMerge}><MergeIcon />옆 칸과 합치기</button></div>}
    </aside>
  );
}

export function EmptyInspector() {
  return <aside className="panel insp empty-detail" aria-label="고른 컷"><span className="meta">컷을 고르면 여기서 다듬어요</span></aside>;
}
