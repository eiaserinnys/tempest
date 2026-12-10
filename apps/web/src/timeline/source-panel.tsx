import { useEffect, useLayoutEffect, useRef, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { LibraryItem } from '../api';
import { useLikedScenes } from '../doc/likes';
import { clock, fromSec, probeOf, rat, sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { sourceFacts } from '../format';
import { PlusIcon } from '../icons';
import { SceneTile } from '../library/scene-tile';
import { followLink, sourcePath } from '../router';
import { Person } from '../ui/controls';
import { startDrag, type DragItem } from './drag';
import { sceneFits } from './drawer';
import { ensureStrip } from './media-cache';
import { choicePiece, scenePiece, type Piece } from './ops';

type Props = {
  file: LibraryItem; views: MediaViews | undefined; scenes: Scene[]; picked: string | null; current: string | null; used: Map<string, number>; fileUsed: boolean; fit: number | null; likedOnly: boolean; detecting: boolean;
  canEdit: boolean; className?: string; onPick: (scene: string | null) => void; onPut: (piece: Piece) => void; onDrag?: (piece: Piece | null) => void; onRemove: () => void;
};

export function SourcePanel(p: Props) {
  const probe = probeOf(p.file.probe);
  const duration = probe?.duration ?? 0;
  const facts = sourceFacts(p.file.kind, probe);
  const whole: Scene = { id: `whole:${p.file.id}`, media: p.file.id, rev: 0, in_t: rat(0), out_t: fromSec(duration), label: '전체', tags: [], by: '', clip_key: null, thumb_key: null, detected_by: null, liked: false };
  const grid = useRef<HTMLDivElement>(null);
  const chosen = choicePiece(p.file, p.scenes, p.picked);
  const marked = useLikedScenes(p.scenes);
  const shown = p.likedOnly ? marked.filter((scene) => scene.liked) : marked;
  const pressed = useRef<number | null>(null);
  const pressing = (event: MouseEvent) => {
    const tile = (event.target as HTMLElement).closest('.tile-like')?.closest('.scene-tile');
    if (tile) pressed.current = [...grid.current!.querySelectorAll('.scene-tile')].indexOf(tile);
  };
  useLayoutEffect(() => {
    const at = pressed.current;
    pressed.current = null;
    if (at === null || document.activeElement !== document.body) return;
    const tiles = grid.current!.querySelectorAll('.scene-tile');
    const next = tiles[Math.min(at, tiles.length - 1)];
    (next?.querySelector<HTMLElement>('.tile-like') ?? next?.querySelector<HTMLElement>('.thumb'))?.focus();
  });
  useEffect(() => {
    const on = grid.current?.querySelector<HTMLElement>('.scene-tile.on');
    on?.scrollIntoView({ block: 'nearest' });
    if (grid.current?.contains(document.activeElement)) on?.querySelector<HTMLElement>('.thumb')?.focus({ preventScroll: true });
  }, [p.picked]);
  const wholePiece = choicePiece(p.file, p.scenes, null);
  const key = (piece: Piece | null) => (event: KeyboardEvent) => { if (event.key === 'Enter' && p.canEdit && piece) { event.preventDefault(); p.onPut(piece); } };
  const click = (piece: Piece | null, id: string | null) => (event: MouseEvent) => { p.onPick(id); if (event.detail === 2 && p.canEdit && piece) p.onPut(piece); };
  const drag = (piece: Piece | null, item: DragItem) => p.canEdit && piece ? (event: DragEvent) => { startDrag(event, item); p.onDrag?.(piece); } : undefined;
  const empty = p.scenes.length > 0 ? null : p.detecting ? '씬 찾는 중' : p.file.status === 'ready' ? '씬이 없어요' : p.file.status === 'failed' ? '파일을 처리하지 못해 씬을 찾지 못했어요' : '씬을 찾는 중이에요';
  return (
    <aside className={`panel insp src-panel${p.className ? ` ${p.className}` : ''}`} aria-label="소스">
      <div className="insp-head">
        <h2 className="panel-title ell selectable" title={p.file.name}>{p.file.name}</h2>
        {p.canEdit && <button type="button" className="btn sm" disabled={p.fileUsed} title={p.fileUsed ? '타임라인이 쓰는 파일이라 뺄 수 없어요' : undefined} onClick={p.onRemove}>빼기</button>}
      </div>
      <div className="src-facts">
        <span className="meta ell selectable">{clock(duration)}{facts.resolution && <><span className="sep" aria-hidden="true" />{facts.resolution}</>}{facts.fps && <><span className="sep" aria-hidden="true" />{facts.fps}</>}</span>
      </div>
      <div className="src-facts">
        <Person by={p.file.uploaded_by} />
        <span className="sp" />
        <a className="btn ghost sm" href={sourcePath(p.file.id)} onClick={followLink}>원본에서 보기</a>
      </div>
      <div ref={grid} className="src-grid" onClickCapture={pressing}>
        <SceneTile scene={whole} views={p.views} ensureThumbs={ensureStrip} poster={p.file.poster_url} selected={p.picked === null} onPick={click(wholePiece, null)} onKeyDown={key(wholePiece)}
          onDragStart={drag(wholePiece, { kind: 'media', id: p.file.id })} onDragEnd={() => p.onDrag?.(null)} />
        {shown.map((scene) => {
          const beat = p.used.get(scene.id);
          const piece = scenePiece(scene);
          return (
            <SceneTile key={scene.id} scene={scene} views={p.views} ensureThumbs={ensureStrip} likable={p.canEdit} selected={scene.id === p.picked} current={scene.id === p.current} dim={!sceneFits(scene, p.fit)}
              used={beat !== undefined ? (beat > 0 ? `비트 ${beat}` : '씀') : null} onPick={click(piece, scene.id)} onKeyDown={key(piece)}
              onDragStart={drag(piece, { kind: 'scene', id: scene.id })} onDragEnd={() => p.onDrag?.(null)} />
          );
        })}
        {empty && <span className="meta src-empty">{empty}</span>}
      </div>
      {p.canEdit && <button type="button" className="btn primary src-put" disabled={!chosen} onClick={() => chosen && p.onPut(chosen)}><PlusIcon />넣기</button>}
    </aside>
  );
}
