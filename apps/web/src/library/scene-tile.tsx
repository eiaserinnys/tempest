import { useState, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { clock, lengthLabel, sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { VideoIcon } from '../icons';

type Props = {
  scene: Scene; views: MediaViews | undefined; selected: boolean; used?: string | null; size?: 'sm' | 'lg';
  caption?: React.ReactNode; onPick: (event: MouseEvent) => void; onDragStart?: (event: DragEvent) => void; onDragEnd?: () => void; onKeyDown?: (event: KeyboardEvent) => void;
};

export const SCENE_DRAG = 'application/x-tempest-scene';

export function SceneTile({ scene, views, selected, used, size = 'sm', caption, onPick, onDragStart, onDragEnd, onKeyDown }: Props) {
  const [scrub, setScrub] = useState<number | null>(null);
  const inSec = sec(scene.in_t); const length = sec(scene.out_t) - inSec;
  const thumb = views?.scenes.find((s) => s.id === scene.id)?.thumb_url ?? null;
  const strip = views?.thumbs ?? [];
  const at = scrub === null ? null : inSec + scrub * length;
  const frame = at === null || strip.length === 0 ? null : strip.reduce((best, item) => (Math.abs(item.t - at) < Math.abs(best.t - at) ? item : best), strip[0]);
  const move = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setScrub(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
  };
  const label = scene.label ?? '라벨 없음';
  return (
    <div className={`scene-tile ${size}${selected ? ' on' : ''}${used ? ' used' : ''}`}>
      <button
        type="button" className="thumb" aria-label={`${label} ${lengthLabel(length)}`} aria-pressed={selected}
        draggable={Boolean(onDragStart)} onDragStart={onDragStart} onDragEnd={onDragEnd} onClick={onPick} onKeyDown={onKeyDown}
        onPointerMove={strip.length ? move : undefined} onPointerLeave={() => setScrub(null)}
      >
        {frame ? <img src={frame.url} alt="" draggable={false} /> : thumb ? <img src={thumb} alt="" draggable={false} /> : <span className="thumb-blank"><VideoIcon /></span>}
        {used && <span className="badge on-scrim used-badge">{used}</span>}
        {at !== null && frame && <><span className="badge on-scrim scrub-time">{clock(at - inSec)}</span><i className="scrub-line" style={{ left: `${(scrub ?? 0) * 100}%` }} /></>}
        <span className="badge on-scrim dur">{lengthLabel(length)}</span>
      </button>
      <span className={scene.label ? 'tile-label ell' : 'tile-label ell dim'} title={label}>{label}</span>
      {caption}
    </div>
  );
}

export function TileSkeleton({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return <div className={`scene-tile ${size}`} aria-hidden="true"><span className="thumb skeleton" /><span className="skeleton line" /></div>;
}
