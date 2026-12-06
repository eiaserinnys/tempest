import { useCallback, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { LibraryItem } from '../api';
import { clock, fromSec, probeOf, rat, sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { PlusIcon } from '../icons';
import { SCENE_DRAG, SceneTile } from '../library/scene-tile';
import { followLink, sourcePath } from '../router';
import { Person } from '../ui/controls';
import { sceneFits } from './drawer';

type Props = {
  file: LibraryItem; views: MediaViews | undefined; scenes: Scene[]; picked: string | null; current: string | null; used: Map<string, number>; fileUsed: boolean; fit: number | null;
  canEdit: boolean; className?: string; onPick: (scene: string | null) => void; onPut: (scene: Scene) => void; onDrag?: (scene: Scene | null) => void; onRemove: () => void;
};

export function SourcePanel(p: Props) {
  const duration = probeOf(p.file.probe)?.duration ?? 0;
  const whole: Scene = { id: `whole:${p.file.id}`, media: p.file.id, rev: 0, in_t: rat(0), out_t: fromSec(duration), label: '전체', tags: [], by: '', clip_key: null, thumb_key: null, detected_by: null };
  const chosen = p.picked ? p.scenes.find((s) => s.id === p.picked) ?? null : null;
  const key = useCallback((scene: Scene) => (event: KeyboardEvent) => { if (event.key === 'Enter' && p.canEdit) { event.preventDefault(); p.onPut(scene); } }, [p]);
  const click = (scene: Scene) => (event: MouseEvent) => { p.onPick(scene.id); if (event.detail === 2 && p.canEdit) p.onPut(scene); };
  const drag = (scene: Scene) => p.canEdit ? (event: DragEvent) => { event.dataTransfer.setData(SCENE_DRAG, scene.id); event.dataTransfer.effectAllowed = 'copy'; p.onDrag?.(scene); } : undefined;
  const empty = p.scenes.length > 0 ? null : p.file.status === 'ready' ? '씬이 없어요' : p.file.status === 'failed' ? '파일을 처리하지 못해 씬을 찾지 못했어요' : '씬을 찾는 중이에요';
  return (
    <aside className={`panel insp src-panel${p.className ? ` ${p.className}` : ''}`} aria-label="소스">
      <div className="insp-head">
        <h2 className="panel-title ell selectable" title={p.file.name}>{p.file.name}</h2>
        {p.canEdit && <button type="button" className="btn sm" disabled={p.fileUsed} title={p.fileUsed ? '타임라인이 쓰는 파일이라 뺄 수 없어요' : undefined} onClick={p.onRemove}>빼기</button>}
      </div>
      <div className="src-facts">
        <Person by={p.file.uploaded_by} />
        <span className="meta">{clock(duration)}</span>
        <span className="sp" />
        <a className="btn ghost sm" href={sourcePath(p.file.id)} onClick={followLink}>원본에서 보기</a>
      </div>
      <div className="src-grid">
        <SceneTile scene={whole} views={p.views} poster={p.file.poster_url} selected={p.picked === null} onPick={() => p.onPick(null)} />
        {p.scenes.map((scene) => {
          const beat = p.used.get(scene.id);
          return (
            <SceneTile key={scene.id} scene={scene} views={p.views} selected={scene.id === p.picked} current={scene.id === p.current} dim={!sceneFits(scene, p.fit)}
              used={beat !== undefined ? (beat > 0 ? `비트 ${beat}` : '씀') : null} onPick={click(scene)} onKeyDown={key(scene)}
              onDragStart={drag(scene)} onDragEnd={() => p.onDrag?.(null)} />
          );
        })}
        {empty && <span className="meta src-empty">{empty}</span>}
      </div>
      {p.canEdit && <button type="button" className="btn primary src-put" disabled={!chosen} onClick={() => chosen && p.onPut(chosen)}><PlusIcon />넣기</button>}
    </aside>
  );
}
