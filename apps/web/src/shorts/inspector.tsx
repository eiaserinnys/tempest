import type { ReactNode } from 'react';
import type { Media } from '../api';
import type { Cut, EditDoc, Op } from '../doc/types';
import { MusicIcon } from '../icons';
import { useRadioGroup } from '../screens/radio';
import { Stepper } from '../ui/controls';
import { SliderField } from '../ui/slider';
import { LAYOUT_LABEL, LAYOUTS, layoutFor, layoutOf, type LayoutName } from './layouts';
import type { Centering } from './monitor';
import { trackKind } from './summary';

export type InspectorTab = 'layout' | 'captions' | 'music';
const TABS: InspectorTab[] = ['layout', 'captions', 'music'];
const TAB_LABEL: Record<InspectorTab, string> = { layout: '배치', captions: '자막', music: '음악' };

function LayoutIcon({ name, doc, cut }: { name: LayoutName; doc: EditDoc; cut: Cut }) {
  const { w, h } = doc.sequence;
  return (
    <svg className="mode-ico" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <rect className="mode-bg" x="0" y="0" width={w} height={h} rx={w / 12} />
      {layoutFor(name, doc.sequence, cut).panels.map((panel, index) => <rect key={index} className="mode-panel" x={panel.rect[0]} y={panel.rect[1]} width={panel.rect[2]} height={panel.rect[3]} />)}
    </svg>
  );
}

const center = (value: number) => Math.min(1, Math.max(0, Math.round(value * 100) / 100));

function CenterField({ label, value, onLive, onCommit, disabled }: { label: string; value: number; onLive: (value: number | null) => void; onCommit: (value: number) => void; disabled: boolean }) {
  return (
    <div className="field">
      <span className="field-l wide">{label}</span>
      <SliderField label={`중심 ${label}`} value={value} min={0} max={1} initial={0.5} show={(v) => v.toFixed(2)} parse={center} fit={center} step={0.01} disabled={disabled} onLive={onLive}
        onCommit={(next) => { onCommit(next); return Promise.resolve('ok'); }} />
    </div>
  );
}

type EditOps = (ops: Op[], merge?: string) => void;

type CenteringProps = { centering: Centering; onCentering: (next: Centering) => void };

function LayoutPanel({ doc, cut, edit, canEdit, centering, onCentering }: { doc: EditDoc; cut: Cut | null; edit: EditOps; canEdit: boolean } & CenteringProps) {
  const current = cut ? layoutOf(cut)?.preset ?? null : null;
  const pick = (name: LayoutName) => { if (cut && canEdit && name !== current) edit([{ op: 'cut.set_layout', target_id: cut.id, args: { layout: layoutFor(name, doc.sequence, cut) } }], `layout:${cut.id}`); };
  const radio = useRadioGroup(LAYOUTS, current ?? 'full', pick);
  if (!cut) return <div className="dock-empty"><span className="meta">컷을 고르면 배치를 바꿔요</span></div>;
  const moved = (axis: 0 | 1, value: number) => { const pos: [number, number] = [...cut.motion.pos]; pos[axis] = value; return pos; };
  const centerField = (label: string, axis: 0 | 1) => (
    <CenterField label={label} value={(centering?.id === cut.id ? centering.pos : cut.motion.pos)[axis]} disabled={!canEdit}
      onLive={(value) => onCentering(value === null ? null : { id: cut.id, pos: moved(axis, value) })}
      onCommit={(value) => edit([{ op: 'cut.set_motion', target_id: cut.id, args: { pos: moved(axis, value) } }], `motion:${cut.id}`)} />
  );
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
        {centerField('가로', 0)}
        {centerField('세로', 1)}
      </div>
    </div>
  );
}

const TRACK_LABEL: Record<string, string> = { music: '음악', narration: '내레이션' };

function MusicPanel({ doc, media, edit, canEdit }: { doc: EditDoc; media: Map<string, Media>; edit: EditOps; canEdit: boolean }) {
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
                onStep={(step) => edit([{ op: 'audio.set_level', args: { track, level_db: level + step } }], `level:${track}`)} />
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

type Props = { tab: InspectorTab; onTab: (tab: InspectorTab) => void; doc: EditDoc; cut: Cut | null; media: Map<string, Media>; edit: EditOps; canEdit: boolean; captions: ReactNode } & CenteringProps;

export function Inspector({ tab, onTab, doc, cut, media, edit, canEdit, captions, centering, onCentering }: Props) {
  const radio = useRadioGroup(TABS, tab, onTab);
  return (
    <aside className="panel insp short-insp" aria-label="고치기">
      <span className="seg" role="radiogroup" aria-label="고칠 것">
        {TABS.map((name) => <button key={name} type="button" className={tab === name ? 'on' : undefined} {...radio(name)}>{TAB_LABEL[name]}</button>)}
      </span>
      <div className="insp-body">
        {tab === 'layout' && <LayoutPanel doc={doc} cut={cut} edit={edit} canEdit={canEdit} centering={centering} onCentering={onCentering} />}
        {tab === 'captions' && captions}
        {tab === 'music' && <MusicPanel doc={doc} media={media} edit={edit} canEdit={canEdit} />}
      </div>
    </aside>
  );
}
