import { lengthLabel, sec } from '../doc/time';
import type { AudioClip, Op, Outcome, Rational } from '../doc/types';
import { TrashIcon } from '../icons';
import { NumField } from './inspector';
import { fpsValue } from './layout';
import { trimClipStart, updateClip } from './ops';

type Props = { clip: AudioClip; name: string; fps: Rational; duration: number | null; canEdit: boolean; onEdit: (field: string, build: (clip: AudioClip) => Op) => Promise<Outcome>; onRemove: () => void };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const tidy = (value: number) => String(Math.round(value * 100) / 100);

export function AudioInspector({ clip, name, fps, duration, canEdit, onEdit, onRemove }: Props) {
  const rate = fpsValue(fps);
  const length = clip.seq_out - clip.seq_in;
  const framesIn = (seconds: number) => Math.floor(seconds * rate / clip.atempo + 1e-6);
  const earliest = Math.max(0, clip.seq_in - framesIn(sec(clip.src_in_t)));
  const latest = duration === null ? Infinity : Math.max(clip.seq_out, clip.seq_in + framesIn(duration - sec(clip.src_in_t)));
  const seconds = (count: number) => tidy(count / rate);
  const fade = (current: number) => (text: number) => clamp(Math.round(text * rate), 0, Math.max(length, current));
  return (
    <aside className="panel insp" aria-label="고른 소리">
      <div className="insp-head">
        <h2 className="panel-title ell selectable" title={name}>{name}</h2>
        {canEdit && <button type="button" className="ibtn" aria-label="소리 빼기" title="빼기" onClick={onRemove}><TrashIcon /></button>}
      </div>
      <dl className="facts">
        <dt>길이</dt><dd>{lengthLabel(length / rate)}</dd>
        <dt>시작</dt><dd><NumField label="시작" value={clip.seq_in} show={String} parse={(t) => clamp(Math.round(t), earliest, clip.seq_out - 1)} unit="f" step={1} disabled={!canEdit} onCommit={(value) => onEdit('start', (now) => trimClipStart(now, value, fps))} /></dd>
        <dt>끝</dt><dd><NumField label="끝" value={clip.seq_out} show={String} parse={(t) => clamp(Math.round(t), clip.seq_in + 1, latest)} unit="f" step={1} disabled={!canEdit} onCommit={(value) => onEdit('end', (now) => updateClip(now, { seq_out: value }))} /></dd>
        <dt>페이드 인</dt><dd><NumField label="페이드 인" value={clip.fade_in} show={seconds} parse={fade(clip.fade_in)} unit="초" step={1} disabled={!canEdit} onCommit={(value) => onEdit('fade-in', (now) => updateClip(now, { fade_in: value }))} /></dd>
        <dt>페이드 아웃</dt><dd><NumField label="페이드 아웃" value={clip.fade_out} show={seconds} parse={fade(clip.fade_out)} unit="초" step={1} disabled={!canEdit} onCommit={(value) => onEdit('fade-out', (now) => updateClip(now, { fade_out: value }))} /></dd>
        <dt>음량</dt><dd><NumField label="음량" value={clip.level_db ?? 0} show={tidy} parse={(t) => clamp(Math.round(t * 10) / 10, -60, 12)} unit="dB" step={1} signed disabled={!canEdit} onCommit={(value) => onEdit('level', (now) => updateClip(now, { level_db: value }))} /></dd>
      </dl>
    </aside>
  );
}
