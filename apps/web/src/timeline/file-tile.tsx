import { useState, type MouseEvent, type PointerEvent } from 'react';
import type { LibraryItem } from '../api';
import { clock, lengthLabel, probeOf } from '../doc/time';
import type { MediaViews } from '../doc/types';
import { VideoIcon } from '../icons';
import { nearestThumb } from '../library/scene-tile';
import { Person } from '../ui/controls';

type Props = { file: LibraryItem; views: MediaViews | undefined; scenes: number; used: number; selected: boolean; onPick: (event: MouseEvent) => void };

export function FileTile({ file, views, scenes, used, selected, onPick }: Props) {
  const [scrub, setScrub] = useState<number | null>(null);
  const duration = probeOf(file.probe)?.duration ?? null;
  const strip = views?.thumbs ?? [];
  const at = scrub === null || duration === null ? null : scrub * duration;
  const frame = at === null ? null : nearestThumb(strip, at);
  const move = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setScrub(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
  };
  const scrubbing = at !== null && frame !== null;
  return (
    <div className={`file-tile${selected ? ' on' : ''}`}>
      <button type="button" className="thumb" aria-label={duration === null ? file.name : `${file.name} ${lengthLabel(duration)}`} aria-pressed={selected}
        onClick={onPick} onPointerMove={strip.length && duration !== null ? move : undefined} onPointerLeave={() => setScrub(null)}>
        {frame ? <img src={frame.url} alt="" draggable={false} /> : file.poster_url ? <img src={file.poster_url} alt="" draggable={false} /> : <span className="thumb-blank"><VideoIcon /></span>}
        {used > 0 && !scrubbing && <span className="badge on-scrim used-badge">씀 {used}</span>}
        {scrubbing && <><span className="badge on-scrim scrub-time">{clock(at)}</span><i className="scrub-line" style={{ left: `${(scrub ?? 0) * 100}%` }} /></>}
        {file.status === 'failed' && <span className="badge on-scrim state-badge"><span className="dot err" />실패</span>}
        {file.status !== 'failed' && file.status !== 'ready' && <span className="badge on-scrim state-badge"><span className="dot warn" />처리 중</span>}
        {scenes > 0 && <span className="badge on-scrim scene-n">씬 {scenes}</span>}
        {duration !== null && <span className="badge on-scrim dur">{lengthLabel(duration)}</span>}
      </button>
      <span className="tile-label ell" title={file.name}>{file.name}</span>
      <Person by={file.uploaded_by} />
    </div>
  );
}

export function FileSkeleton() {
  return <div className="file-tile" aria-hidden="true"><span className="thumb skeleton" /><span className="skeleton line" /></div>;
}
