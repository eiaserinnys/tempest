import { useEffect, useState, type ReactNode } from 'react';
import type { Media } from '../api';
import type { Cut, EditDoc, Op } from '../doc/types';
import { BackIcon, MusicIcon, NextIcon } from '../icons';
import { useRadioGroup } from '../screens/radio';
import { LAYOUT_LABEL, LAYOUTS, layoutFor, layoutOf, type LayoutName } from './layouts';
import { trackKind } from './summary';

export type InspectorTab = 'layout' | 'captions' | 'music';
const TABS: InspectorTab[] = ['layout', 'captions', 'music'];
const TAB_LABEL: Record<InspectorTab, string> = { layout: '배치', captions: '자막', music: '음악' };

export function Stepper({ value, less, more, onStep, disabled }: { value: ReactNode; less: string; more: string; onStep: (step: number) => void; disabled?: boolean }) {
  return (
    <span className="stepper">
      <button type="button" className="ibtn sm" aria-label={less} title={less} disabled={disabled} onClick={(e) => onStep(e.shiftKey ? -10 : -1)}><BackIcon /></button>
      <span className="step-v" aria-live="polite">{value}</span>
      <button type="button" className="ibtn sm" aria-label={more} title={more} disabled={disabled} onClick={(e) => onStep(e.shiftKey ? 10 : 1)}><NextIcon /></button>
    </span>
  );
}

function LayoutIcon({ name, doc, cut }: { name: LayoutName; doc: EditDoc; cut: Cut }) {
  const { w, h } = doc.sequence;
  return (
    <svg className="mode-ico" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <rect className="mode-bg" x="0" y="0" width={w} height={h} rx={w / 12} />
      {layoutFor(name, doc.sequence, cut).panels.map((panel, index) => <rect key={index} className="mode-panel" x={panel.rect[0]} y={panel.rect[1]} width={panel.rect[2]} height={panel.rect[3]} />)}
    </svg>
  );
}

function CenterField({ label, value, onCommit, disabled }: { label: string; value: number; onCommit: (value: number) => void; disabled: boolean }) {
  const [draft, setDraft] = useState(value.toFixed(2));
  useEffect(() => setDraft(value.toFixed(2)), [value]);
  const commit = () => {
    const next = Math.round(Math.min(1, Math.max(0, Number(draft))) * 100) / 100;
    if (Number.isFinite(next) && next !== value) onCommit(next); else setDraft(value.toFixed(2));
  };
  return (
    <label className="field">
      <span className="field-l wide">{label}</span>
      <span className="input"><input type="number" min={0} max={1} step={0.01} aria-label={`중심 ${label}`} value={draft} disabled={disabled} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { setDraft(value.toFixed(2)); (e.target as HTMLInputElement).blur(); } }} /></span>
    </label>
  );
}

function LayoutPanel({ doc, cut, edit, canEdit }: { doc: EditDoc; cut: Cut | null; edit: (ops: Op[]) => void; canEdit: boolean }) {
  const current = cut ? layoutOf(cut)?.preset ?? null : null;
  const pick = (name: LayoutName) => { if (cut && canEdit && name !== current) edit([{ op: 'cut.set_layout', target_id: cut.id, args: { layout: layoutFor(name, doc.sequence, cut) } }]); };
  const radio = useRadioGroup(LAYOUTS, current ?? 'full', pick);
  if (!cut) return <div className="dock-empty"><span className="meta">컷을 고르면 배치를 바꿔요</span></div>;
  const move = (axis: 0 | 1, value: number) => { const pos: [number, number] = [...cut.motion.pos]; pos[axis] = value; edit([{ op: 'cut.set_motion', target_id: cut.id, args: { pos } }]); };
  return (
    <div className="stack g3">
      <div className="modes" role="radiogroup" aria-label="배치">
        {LAYOUTS.map((name) => {
          const props = radio(name);
          return (
            <button key={name} type="button" {...props} aria-checked={name === current} tabIndex={name === (current ?? 'full') ? 0 : -1} className={name === current ? 'mode on' : 'mode'} disabled={!canEdit}>
              <LayoutIcon name={name} doc={doc} cut={cut} /><span className="ell">{LAYOUT_LABEL[name]}</span>
            </button>
          );
        })}
      </div>
      <div className="stack">
        <span className="section-label">중심</span>
        <CenterField label="가로" value={cut.motion.pos[0]} onCommit={(v) => move(0, v)} disabled={!canEdit} />
        <CenterField label="세로" value={cut.motion.pos[1]} onCommit={(v) => move(1, v)} disabled={!canEdit} />
      </div>
    </div>
  );
}

const TRACK_LABEL: Record<string, string> = { music: '음악', narration: '내레이션' };

function MusicPanel({ doc, media, edit, canEdit }: { doc: EditDoc; media: Map<string, Media>; edit: (ops: Op[]) => void; canEdit: boolean }) {
  const tracks = [...new Set([...Object.keys(doc.audio.tracks), ...doc.audio.clips.map((clip) => clip.track)])];
  if (!tracks.length) return <div className="dock-empty"><span className="t">음악이 없어요</span><span className="meta">라이브러리에서 음악을 올려 넣어요</span></div>;
  return (
    <div className="stack g3">
      {tracks.map((track) => {
        const name = TRACK_LABEL[trackKind(doc, track)] ?? track;
        const level = doc.audio.tracks[track]?.level_db ?? 0;
        return (
          <div key={track} className="track-row">
            <div className="row"><MusicIcon /><span className="grow ell track-name">{name}</span>
              <Stepper value={`${level > 0 ? '+' : ''}${level} dB`} less={`${name} 음량 낮추기`} more={`${name} 음량 높이기`} disabled={!canEdit}
                onStep={(step) => edit([{ op: 'audio.set_level', args: { track, level_db: level + step } }])} />
            </div>
            {doc.audio.clips.filter((clip) => clip.track === track).map((clip) => (
              <div key={clip.id} className="row clip-line"><span className="meta ell grow selectable">{media.get(clip.media)?.name ?? clip.media}</span>{clip.atempo !== 1 && <span className="badge">배속 {clip.atempo}×</span>}</div>
            ))}
          </div>
        );
      })}
      <span className="meta">목표 {doc.audio.target.lufs} LUFS<span className="sep" aria-hidden="true" />피크 {doc.audio.target.tp} dBTP 이하</span>
    </div>
  );
}

type Props = { tab: InspectorTab; onTab: (tab: InspectorTab) => void; doc: EditDoc; cut: Cut | null; media: Map<string, Media>; edit: (ops: Op[]) => void; canEdit: boolean; captions: ReactNode };

export function Inspector({ tab, onTab, doc, cut, media, edit, canEdit, captions }: Props) {
  const radio = useRadioGroup(TABS, tab, onTab);
  return (
    <aside className="panel insp short-insp" aria-label="고치기">
      <span className="seg" role="radiogroup" aria-label="고칠 것">
        {TABS.map((name) => <button key={name} type="button" className={tab === name ? 'on' : undefined} {...radio(name)}>{TAB_LABEL[name]}</button>)}
      </span>
      <div className="insp-body">
        {tab === 'layout' && <LayoutPanel doc={doc} cut={cut} edit={edit} canEdit={canEdit} />}
        {tab === 'captions' && captions}
        {tab === 'music' && <MusicPanel doc={doc} media={media} edit={edit} canEdit={canEdit} />}
      </div>
    </aside>
  );
}
