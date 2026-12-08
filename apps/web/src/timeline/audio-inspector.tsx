import { lengthLabel, sec } from '../doc/time';
import type { AudioClip, Edit, Op, Outcome, Rational } from '../doc/types';
import { TrashIcon } from '../icons';
import { Switch } from '../ui/controls';
import { TimeField } from '../ui/num-field';
import { SliderField } from '../ui/slider';
import { fpsValue } from './layout';
import { decibel, onClip, trimClipStart, updateClip } from './ops';

type Props = { clip: AudioClip; name: string; fps: Rational; duration: number | null; canEdit: boolean; onEdit: (field: string, edit: Edit, idle?: boolean) => Promise<Outcome>; onLive: (edit: Edit | null) => void; onRemove: () => void };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const tidy = (value: number) => String(Math.round(value * 100) / 100);
const QUIETEST_TARGET = -70;
const FIRST_TARGET = -16;
const loudness = (value: number) => clamp(Math.round(value * 10) / 10, QUIETEST_TARGET, 0);
const unset = () => '–';

export function AudioInspector({ clip, name, fps, duration, canEdit, onEdit, onLive, onRemove }: Props) {
  const rate = fpsValue(fps);
  const length = clip.seq_out - clip.seq_in;
  const framesIn = (seconds: number) => Math.floor(seconds * rate / clip.atempo + 1e-6);
  const earliest = Math.max(0, clip.seq_in - framesIn(sec(clip.src_in_t)));
  const latest = duration === null ? Infinity : Math.max(clip.seq_out, clip.seq_in + framesIn(duration - sec(clip.src_in_t)));
  const seconds = (count: number) => tidy(count / rate);
  const start = (frame: number) => clamp(Math.round(frame), earliest, clip.seq_out - 1);
  const end = (frame: number) => clamp(Math.round(frame), clip.seq_in + 1, latest);
  const fade = (current: number) => (frame: number) => clamp(Math.round(frame), 0, Math.max(length, current));
  const own = (build: (now: AudioClip, value: number) => Op) => (value: number) => onClip(clip.id, (now) => build(now, value));
  const bind = (field: string, edit: (value: number) => Edit) => ({
    disabled: !canEdit,
    onLive: (value: number | null) => onLive(value === null ? null : edit(value)),
    onCommit: (value: number, idle?: boolean) => onEdit(field, edit(value), idle),
  });
  const target = clip.target_lufs ?? null;
  const setTarget = own((now, value) => updateClip(now, { target_lufs: value }));
  const switchTarget = (on: boolean) => void onEdit('target', onClip(clip.id, (now) => updateClip(now, { target_lufs: on ? FIRST_TARGET : null })));
  const fadeField = (label: string, field: string, key: 'fade_in' | 'fade_out') => (
    <SliderField label={label} value={clip[key]} min={0} max={Math.max(length, clip[key])} initial={0} show={seconds} parse={(t) => fade(clip[key])(t * rate)} fit={fade(clip[key])} unit="초" step={1}
      {...bind(field, own((now, value) => updateClip(now, { [key]: value })))} />
  );
  return (
    <aside className="panel insp ctl" aria-label="고른 소리">
      <div className="insp-head">
        <h2 className="panel-title ell selectable" title={name}>{name}</h2>
        {canEdit && <button type="button" className="ibtn" aria-label="소리 빼기" title="빼기" onClick={onRemove}><TrashIcon /></button>}
      </div>
      <dl className="facts">
        <dt>길이</dt><dd>{lengthLabel(length / rate)}</dd>
        <dt>시작</dt><dd><TimeField label="시작" value={clip.seq_in} show={String} parse={start} fit={start} unit="f" disabled={!canEdit} onCommit={(value, idle) => onEdit('start', onClip(clip.id, (now) => trimClipStart(now, value, fps)), idle)} /></dd>
        <dt>끝</dt><dd><TimeField label="끝" value={clip.seq_out} show={String} parse={end} fit={end} unit="f" disabled={!canEdit} onCommit={(value, idle) => onEdit('end', onClip(clip.id, (now) => updateClip(now, { seq_out: value })), idle)} /></dd>
        <dt>페이드 인</dt><dd>{fadeField('페이드 인', 'fade-in', 'fade_in')}</dd>
        <dt>페이드 아웃</dt><dd>{fadeField('페이드 아웃', 'fade-out', 'fade_out')}</dd>
        <dt>음량</dt><dd><SliderField label="음량" value={clip.level_db ?? 0} min={-60} max={12} initial={0} show={tidy} parse={decibel} fit={decibel} unit="dB" step={1} signed {...bind('level', own((now, value) => updateClip(now, { level_db: value })))} /></dd>
        <dt>음량 맞추기</dt>
        <dd className="row insp-sound"><Switch bare label="음량 맞추기" checked={target !== null} disabled={!canEdit} onChange={switchTarget} /></dd>
        <dt>목표 음량</dt>
        <dd>
          <SliderField key={target === null ? 'off' : 'on'} label="목표 음량" value={target ?? QUIETEST_TARGET} min={QUIETEST_TARGET} max={0} initial={FIRST_TARGET} show={target === null ? unset : tidy} parse={loudness} fit={loudness} unit={target === null ? undefined : 'LUFS'} step={1} signed
            {...bind('target', setTarget)} disabled={!canEdit || target === null} />
        </dd>
      </dl>
    </aside>
  );
}
