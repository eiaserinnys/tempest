import { useEffect, useRef, useState } from 'react';
import { clock, lengthLabel, sec, subT, toFrames } from '../doc/time';
import type { Cell, Cut, Op, Outcome, Rational, Scene, Slate } from '../doc/types';
import { BackIcon, LockIcon, MergeIcon, NextIcon, TrashIcon, VideoIcon } from '../icons';
import { Kbd, Switch } from '../ui/controls';
import { fpsValue, slotLabel } from './layout';
import { setAudio, setDissolve, setMotion, setOpacity, setSpeed, SOURCE_SOUND } from './ops';

type CutProps = { cut: Cut; scene: Scene | undefined; mediaName: string; thumb: string | null; fps: Rational; sound: boolean; canEdit: boolean; onSlip: (frames: number) => void; onEdit: (field: string, build: (cut: Cut) => Op) => Promise<Outcome>; onRemove: () => void };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const tidy = (value: number) => String(Math.round(value * 100) / 100);

type NumProps = { label: string; value: number; show: (value: number) => string; parse: (text: number) => number; unit?: string; step: number; signed?: boolean; disabled: boolean; onCommit: (value: number) => Promise<Outcome> };

export function NumField({ label, value, show, parse, unit, step, signed, disabled, onCommit }: NumProps) {
  const [draft, setDraft] = useState(show(value));
  useEffect(() => setDraft(show(value)), [value]);
  const sending = useRef<number | null>(null);
  const stored = useRef(value);
  stored.current = value;
  const typed = () => draft.trim() === '' ? NaN : Number(draft);
  const nudge = (direction: 1 | -1) => {
    if (Number.isFinite(typed())) setDraft(show(parse(Number(show(parse(typed()) + direction * step)))));
  };
  const commit = () => {
    const next = Number.isFinite(typed()) && draft !== show(value) ? parse(typed()) : value;
    if (next === value) { setDraft(show(value)); return; }
    if (next === sending.current) return;
    sending.current = next;
    void onCommit(next).then((outcome) => { sending.current = null; if (outcome !== 'ok') setDraft(show(stored.current)); });
  };
  return (
    <span className="input">
      <input type="text" inputMode={signed ? 'text' : 'decimal'} aria-label={label} value={draft} disabled={disabled} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit(); }
          if (e.key === 'Escape') setDraft(show(value));
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); nudge(e.key === 'ArrowUp' ? 1 : -1); }
        }} />
      {unit && <span className="meta">{unit}</span>}
    </span>
  );
}

export function slipLabel(srcIn: Rational, scene: Pick<Scene, 'in_t'> | undefined, fps: Rational) {
  if (!scene) return `${toFrames(srcIn, fps)}f`;
  const offset = toFrames(subT(srcIn, scene.in_t), fps);
  return `${offset > 0 ? '+' : ''}${offset}f`;
}

export function CutInspector({ cut, scene, mediaName, thumb, fps, sound, canEdit, onSlip, onEdit, onRemove }: CutProps) {
  const rate = fpsValue(fps);
  const frames = cut.seq_out - cut.seq_in;
  const seconds = (count: number) => tidy(count / rate);
  const dissolveFrames = (text: number) => clamp(Math.round(text * rate), 0, frames);
  const ratio = (text: number) => clamp(Math.round(text * 100) / 100, 0, 1);
  const moveTo = (axis: 0 | 1, value: number) => (now: Cut) => { const pos: [number, number] = [...now.motion.pos]; pos[axis] = value; return setMotion(now, { pos }); };
  const length = (cut.seq_out - cut.seq_in) / fpsValue(fps);
  const switching = useRef(false);
  const switchSound = (on: boolean) => {
    if (switching.current) return;
    switching.current = true;
    void onEdit('audio', (now) => setAudio(now, on ? SOURCE_SOUND : null)).finally(() => { switching.current = false; });
  };
  return (
    <aside className="panel insp" aria-label="고른 컷">
      <div className="insp-head">
        <h2 className="panel-title ell selectable">{scene?.label ?? mediaName}</h2>
        {canEdit && <button type="button" className="ibtn" aria-label="컷 빼기" title="빼기" onClick={onRemove}><TrashIcon /></button>}
      </div>
      <div className="insp-src">
        {thumb ? <img src={thumb} alt="" /> : <span className="thumb-blank"><VideoIcon /></span>}
        <span className="insp-file">
          <span className="meta ell selectable">{mediaName}</span>
          <span className="meta selectable">소스 창 {clock(sec(cut.src_in_t), 2)} → {clock(sec(cut.src_out_t), 2)}</span>
        </span>
      </div>
      <dl className="facts">
        <dt>칸</dt><dd className="row">{slotLabel(cut.slot) ?? `${cut.seq_in}–${cut.seq_out}f`}<span className="sep" aria-hidden="true" />{lengthLabel(length)}{cut.slot && <LockIcon />}</dd>
        <dt>슬립</dt>
        <dd className="row">
          <span className="stepper">
            <button type="button" className="ibtn sm" aria-label="1프레임 앞으로 슬립" title="1프레임 앞, Shift 10프레임" disabled={!canEdit} onClick={(e) => onSlip(e.shiftKey ? -10 : -1)}><BackIcon /></button>
            <span className="step-v" aria-live="polite">{slipLabel(cut.src_in_t, scene, fps)}</span>
            <button type="button" className="ibtn sm" aria-label="1프레임 뒤로 슬립" title="1프레임 뒤, Shift 10프레임" disabled={!canEdit} onClick={(e) => onSlip(e.shiftKey ? 10 : 1)}><NextIcon /></button>
          </span>
          <span className="meta keys"><Kbd>,</Kbd><Kbd>.</Kbd></span>
        </dd>
        <dt>디졸브 인</dt><dd><NumField label="디졸브 인" value={cut.dissolve_in} show={seconds} parse={dissolveFrames} unit="초" step={1} disabled={!canEdit} onCommit={(value) => onEdit('dissolve-in', (now) => setDissolve(now, { dissolve_in: value }))} /></dd>
        <dt>디졸브 아웃</dt><dd><NumField label="디졸브 아웃" value={cut.dissolve_out} show={seconds} parse={dissolveFrames} unit="초" step={1} disabled={!canEdit} onCommit={(value) => onEdit('dissolve-out', (now) => setDissolve(now, { dissolve_out: value }))} /></dd>
        <dt>불투명도</dt><dd><NumField label="불투명도" value={cut.opacity} show={(v) => String(Math.round(v * 100))} parse={(t) => clamp(Math.round(t), 0, 100) / 100} unit="%" step={0.01} disabled={!canEdit} onCommit={(value) => onEdit('opacity', (now) => setOpacity(now, value))} /></dd>
        <dt>크기</dt><dd><NumField label="크기" value={cut.motion.scale} show={(v) => String(Math.round(v * 100))} parse={(t) => clamp(Math.round(t), 1, 400) / 100} unit="%" step={0.01} disabled={!canEdit} onCommit={(value) => onEdit('scale', (now) => setMotion(now, { scale: value }))} /></dd>
        <dt>위치 가로</dt><dd><NumField label="위치 가로" value={cut.motion.pos[0]} show={(v) => v.toFixed(2)} parse={ratio} step={0.01} disabled={!canEdit} onCommit={(value) => onEdit('pos-x', moveTo(0, value))} /></dd>
        <dt>위치 세로</dt><dd><NumField label="위치 세로" value={cut.motion.pos[1]} show={(v) => v.toFixed(2)} parse={ratio} step={0.01} disabled={!canEdit} onCommit={(value) => onEdit('pos-y', moveTo(1, value))} /></dd>
        <dt>배속</dt><dd><NumField label="배속" value={cut.speed} show={tidy} parse={(t) => clamp(Math.round(t * 100) / 100, 0.1, 16)} unit="×" step={0.1} disabled={!canEdit} onCommit={(value) => onEdit('speed', (now) => setSpeed(now, value))} /></dd>
        <dt>원본 소리</dt>
        <dd className="row insp-sound">
          <NumField label="원본 소리 음량" value={cut.audio?.level_db ?? 0} show={tidy} parse={(t) => clamp(Math.round(t * 10) / 10, -60, 12)} unit="dB" step={1} signed disabled={!canEdit || !cut.audio} onCommit={(value) => onEdit('audio', (now) => setAudio(now, { level_db: value }))} />
          <Switch bare label="원본 소리" checked={Boolean(cut.audio)} disabled={!canEdit || (!sound && !cut.audio)} title={sound || cut.audio ? undefined : '원본에 소리가 없어요'} onChange={switchSound} />
        </dd>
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
  onResize: (next: { seq_in?: number; seq_out?: number }) => Promise<Outcome>; onSplit: (parts: 2 | 3 | 4) => void; onMerge: (() => void) | null; onRemove: () => void;
};

export function CellInspector({ cell, fps, canEdit, limit, onResize, onSplit, onMerge, onRemove }: CellProps) {
  const rate = fpsValue(fps);
  const seconds = (count: number) => tidy(count / rate);
  const frames = (text: number) => Math.round(text * rate);
  const length = cell.seq_out - cell.seq_in;
  return (
    <aside className="panel insp" aria-label="고른 칸">
      <div className="insp-head">
        <h2 className="panel-title ell">V{cell.track} 빈 칸</h2>
        {canEdit && <button type="button" className="ibtn" aria-label="칸 지우기" title="지우기" onClick={onRemove}><TrashIcon /></button>}
      </div>
      <dl className="facts">
        <dt>시작</dt><dd><NumField label="시작" value={cell.seq_in} show={seconds} parse={(t) => limit('in', frames(t))} unit="초" step={1} disabled={!canEdit} onCommit={(value) => onResize({ seq_in: value })} /></dd>
        <dt>끝</dt><dd><NumField label="끝" value={cell.seq_out} show={seconds} parse={(t) => limit('out', frames(t))} unit="초" step={1} disabled={!canEdit} onCommit={(value) => onResize({ seq_out: value })} /></dd>
        <dt>길이</dt><dd><NumField label="길이" value={length} show={seconds} parse={(t) => limit('out', cell.seq_in + frames(t)) - cell.seq_in} unit="초" step={1} disabled={!canEdit} onCommit={(value) => onResize({ seq_out: cell.seq_in + value })} /></dd>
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
