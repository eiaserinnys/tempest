import { useEffect, useState } from 'react';
import { clock, lengthLabel, sec, subT, toFrames } from '../doc/time';
import type { Cut, Rational, Scene, Slate } from '../doc/types';
import { BackIcon, LockIcon, NextIcon, TrashIcon, VideoIcon } from '../icons';
import { Kbd } from '../ui/controls';
import { fpsValue, slotLabel } from './layout';

type CutProps = { cut: Cut; scene: Scene | undefined; mediaName: string; thumb: string | null; fps: Rational; canEdit: boolean; onSlip: (frames: number) => void; onRemove: () => void };

export function CutInspector({ cut, scene, mediaName, thumb, fps, canEdit, onSlip, onRemove }: CutProps) {
  const length = (cut.seq_out - cut.seq_in) / fpsValue(fps);
  const offset = scene ? toFrames(subT(cut.src_in_t, scene.in_t), fps) : null;
  return (
    <aside className="panel insp" aria-label="고른 컷">
      <div className="insp-head">
        <h2 className="panel-title ell selectable">{scene?.label ?? mediaName}</h2>
        {canEdit && <button type="button" className="ibtn" aria-label="컷 빼기" title="빼기" onClick={onRemove}><TrashIcon /></button>}
      </div>
      <div className="insp-src">{thumb ? <img src={thumb} alt="" /> : <span className="thumb-blank"><VideoIcon /></span>}<span className="meta ell selectable">{mediaName}</span></div>
      <dl className="facts">
        <dt>칸</dt><dd className="row">{slotLabel(cut.slot) ?? `${cut.seq_in}–${cut.seq_out}f`}<span className="sep" aria-hidden="true" />{lengthLabel(length)}{cut.slot && <LockIcon />}</dd>
        <dt>소스 창</dt><dd className="selectable">{clock(sec(cut.src_in_t), 2)} → {clock(sec(cut.src_out_t), 2)}</dd>
        <dt>슬립</dt>
        <dd className="row">
          <span className="stepper">
            <button type="button" className="ibtn sm" aria-label="1프레임 앞으로 슬립" title="1프레임 앞" disabled={!canEdit} onClick={(e) => onSlip(e.shiftKey ? -10 : -1)}><BackIcon /></button>
            <span className="step-v" aria-live="polite">{offset === null ? '–' : `${offset > 0 ? '+' : ''}${offset}f`}</span>
            <button type="button" className="ibtn sm" aria-label="1프레임 뒤로 슬립" title="1프레임 뒤" disabled={!canEdit} onClick={(e) => onSlip(e.shiftKey ? 10 : 1)}><NextIcon /></button>
          </span>
          <span className="meta keys"><Kbd>,</Kbd><Kbd>.</Kbd></span>
        </dd>
        {cut.speed !== 1 && <><dt>배속</dt><dd>{cut.speed}×</dd></>}
      </dl>
      <p className="meta keys"><Kbd>Shift</Kbd>10프레임</p>
    </aside>
  );
}

type SlateProps = { slate: Slate; fps: Rational; lengthFrames: number; langs: string[]; canEdit: boolean; onText: (text: Record<string, string>) => void; onRemove: () => void };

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
        {langs.map((lang) => <TextField key={lang} lang={lang} value={slate.text[lang] ?? ''} disabled={!canEdit} onSave={(value) => onText({ ...slate.text, [lang]: value })} />)}
      </div>
    </aside>
  );
}

export function EmptyInspector() {
  return <aside className="panel insp empty-detail" aria-label="고른 컷"><span className="meta">컷을 고르면 여기서 다듬어요</span></aside>;
}
