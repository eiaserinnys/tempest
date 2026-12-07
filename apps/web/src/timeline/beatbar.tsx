import { useState, type Ref } from 'react';
import type { Media } from '../api';
import type { BeatGrid } from '../doc/types';
import { FitIcon, GridIcon, MinusIcon, MusicIcon, PencilIcon, PlusIcon, RetryIcon, TextIcon } from '../icons';
import { InlineEdit } from '../screens/inline-edit';
import { ZOOM_MAX } from './layout';
import type { ZoomControls } from './zoom';

type Props = {
  grid: BeatGrid | null; music: Media[]; analyzing: boolean; canEdit: boolean; hasMusicClip: boolean;
  onPickMusic: (media: Media) => void; onSwapMusic: ((anchor: HTMLElement) => void) | null; onReanalyze: () => void; onGrid: (args: Record<string, number>) => void; onFillBeat: () => void; zoom: ZoomControls; captions: CaptionToggle;
};
type CaptionToggle = { open: boolean; button: Ref<HTMLButtonElement>; toggle: () => void };

function ZoomButtons({ zoom }: { zoom: ZoomControls }) {
  return (
    <span className="row zoom">
      <button type="button" className="ibtn" aria-label="축소" title="축소 (Ctrl+휠)" aria-disabled={zoom.value <= zoom.min} onClick={zoom.zoomOut}><MinusIcon /></button>
      <button type="button" className="ibtn" aria-label="확대" title="확대 (Ctrl+휠)" aria-disabled={zoom.value >= ZOOM_MAX} onClick={zoom.zoomIn}><PlusIcon /></button>
      <button type="button" className="ibtn" aria-label="전체 맞춤" title="전체 맞춤" onClick={zoom.fit}><FitIcon /></button>
    </span>
  );
}

function CaptionButton({ captions }: { captions: CaptionToggle }) {
  return <button ref={captions.button} type="button" className={captions.open ? 'btn on' : 'btn'} aria-pressed={captions.open} onClick={captions.toggle}><TextIcon />자막</button>;
}

function Field({ label, value, unit, edit, canEdit, onSave }: { label: string; value: string; unit: string; edit: string; canEdit: boolean; onSave: (value: number) => void }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <span className="bfield"><span className="meta">{label}</span><InlineEdit label={edit} initial={value} onSave={async (text) => { const n = Number(text); if (!Number.isFinite(n) || n <= 0 && unit !== 'f') throw new Error('bad'); onSave(n); }} onDone={() => setEditing(false)} /></span>;
  return (
    <button type="button" className="bfield" disabled={!canEdit} aria-label={`${edit} 고치기`} onClick={() => setEditing(true)}>
      <span className="meta">{label}</span><strong>{value}</strong><span className="meta">{unit}</span>{canEdit && <PencilIcon />}
    </button>
  );
}

export function BeatBar({ grid, music, analyzing, canEdit, hasMusicClip, onPickMusic, onSwapMusic, onReanalyze, onGrid, onFillBeat, zoom, captions }: Props) {
  const swap = canEdit && onSwapMusic && <button key="swap" type="button" className="btn" aria-haspopup="menu" onClick={(e) => onSwapMusic(e.currentTarget)}><MusicIcon />음악 바꾸기</button>;
  if (!grid) {
    return (
      <div className="beatbar none">
        <MusicIcon />
        <span className="beat-none">{analyzing ? '박자를 찾는 중이에요' : '박자 격자가 없어요'}</span>
        {canEdit && !analyzing && !hasMusicClip && music.map((m) => <button key={m.id} type="button" className="btn" disabled={m.status !== 'ready'} onClick={() => onPickMusic(m)}><span className="ell">{m.name}</span></button>)}
        {canEdit && !analyzing && !hasMusicClip && music.length === 0 && <span className="meta">음악을 올리면 박자를 찾아요</span>}
        {swap}
        <span className="sp" />
        {canEdit && <Field label="손으로" value="120" unit="BPM" edit="템포" canEdit={canEdit} onSave={(bpm) => onGrid({ bpm })} />}
        <ZoomButtons zoom={zoom} />
        <CaptionButton captions={captions} />
      </div>
    );
  }
  return (
    <div className="beatbar">
      <Field label="템포" value={grid.bpm.toFixed(1)} unit="BPM" edit="템포" canEdit={canEdit} onSave={(bpm) => onGrid({ bpm })} />
      <Field label="첫 박" value={String(grid.offset_frame)} unit="f" edit="첫 박" canEdit={canEdit} onSave={(offset) => onGrid({ offset_frame: Math.round(offset) })} />
      <Field label="굵은 선" value={String(grid.bars)} unit="비트마다" edit="굵은 선 간격" canEdit={canEdit} onSave={(bars) => onGrid({ bars: Math.round(bars) })} />
      {grid.source && canEdit && <button type="button" className="btn" disabled={analyzing} onClick={onReanalyze}><RetryIcon />{analyzing ? '분석 중' : '다시 분석'}</button>}
      {swap}
      {canEdit && <button type="button" className="btn" onClick={onFillBeat}><GridIcon />비트 칸 채우기</button>}
      <ZoomButtons zoom={zoom} />
      <CaptionButton captions={captions} />
    </div>
  );
}
