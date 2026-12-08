import { useState, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { likes, useLiked } from '../doc/likes';
import { clock, lengthLabel, sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { HeartIcon, VideoIcon } from '../icons';

type Props = {
  scene: Scene; views: MediaViews | undefined; selected: boolean; used?: string | null; size?: 'sm' | 'lg'; poster?: string | null; dim?: boolean; current?: boolean; likable?: boolean; compact?: boolean;
  caption?: React.ReactNode; ensureThumbs?: (mediaId: string) => void; onPick: (event: MouseEvent) => void; onDragStart?: (event: DragEvent) => void; onDragEnd?: () => void; onKeyDown?: (event: KeyboardEvent) => void;
};

export const nearestThumb = (strip: MediaViews['thumbs'], at: number) => (strip.length === 0 ? null : strip.reduce((best, item) => (Math.abs(item.t - at) < Math.abs(best.t - at) ? item : best), strip[0]));

export const sceneOrStripThumb = (views: MediaViews | undefined, scene: Scene) =>
  (scene.thumb_key === null ? null : views?.scenes.find((s) => s.id === scene.id)?.thumb_url) ?? nearestThumb(views?.thumbs ?? [], (sec(scene.in_t) + sec(scene.out_t)) / 2)?.url ?? null;

function LikeButton({ scene }: { scene: Scene }) {
  const liked = useLiked(scene);
  return <button type="button" className="ibtn badge on-scrim tile-like" aria-label="좋아요" title="좋아요" aria-pressed={liked} onClick={() => void likes.toggle(scene)}><HeartIcon /></button>;
}

export function SceneTile({ scene, views, selected, used, size = 'sm', poster, dim, current, likable, compact, caption, ensureThumbs, onPick, onDragStart, onDragEnd, onKeyDown }: Props) {
  const [scrub, setScrub] = useState<number | null>(null);
  const inSec = sec(scene.in_t); const length = sec(scene.out_t) - inSec;
  const thumb = poster ?? views?.scenes.find((s) => s.id === scene.id)?.thumb_url ?? null;
  const strip = views?.thumbs ?? [];
  const at = scrub === null ? null : inSec + scrub * length;
  const frame = at === null ? null : nearestThumb(strip, at);
  const move = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setScrub(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
  };
  const label = scene.label ?? `${clock(inSec)}~${clock(inSec + length)}`;
  return (
    <div className={`scene-tile ${size}${selected ? ' on' : ''}${used ? ' used' : ''}${dim ? ' dim' : ''}`}>
      <div className="thumb-box">
        <button
          type="button" className="thumb" aria-label={`${label} ${lengthLabel(length)}`} aria-pressed={selected} aria-current={current ? 'true' : undefined}
          draggable={Boolean(onDragStart)} onDragStart={onDragStart} onDragEnd={onDragEnd} onClick={onPick} onKeyDown={onKeyDown}
          onPointerEnter={() => ensureThumbs?.(scene.media)} onPointerMove={move} onPointerLeave={() => setScrub(null)}
        >
          {frame ? <img loading="lazy" decoding="async" src={frame.url} alt="" draggable={false} /> : thumb ? <img loading="lazy" decoding="async" src={thumb} alt="" draggable={false} /> : <span className="thumb-blank"><VideoIcon /></span>}
          {used && !(at !== null && frame) && <span className="badge on-scrim used-badge">{used}</span>}
          {at !== null && frame && <>{!compact && <span className="badge on-scrim scrub-time">{clock(at - inSec)}</span>}<i className="scrub-line" style={{ left: `${(scrub ?? 0) * 100}%` }} /></>}
        </button>
        <span className="tile-corner">
          {likable && <LikeButton scene={scene} />}
          {!compact && <span className="badge on-scrim dur" aria-hidden="true">{lengthLabel(length)}</span>}
        </span>
      </div>
      <span className={scene.label ? 'tile-label ell' : 'tile-label ell dim'} title={label}>{label}</span>
      {caption}
    </div>
  );
}

export function TileSkeleton({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return <div className={`scene-tile ${size}`} aria-hidden="true"><span className="thumb skeleton" /><span className="skeleton line" /></div>;
}
