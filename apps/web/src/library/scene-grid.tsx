import type { Media } from '../api';
import type { MediaViews, Scene } from '../doc/types';
import { CloseIcon } from '../icons';
import { Person } from '../ui/controls';
import type { Use } from './data';
import { SceneTile } from './scene-tile';

export type Condition = { key: string; label: string; clear: () => void };
type Props = { scenes: Scene[]; media: Map<string, Media>; views: Map<string, MediaViews>; uses: Map<string, Use[]>; selected: string | null; onPick: (scene: Scene) => void; ensureThumbs: (mediaId: string) => void; conditions: Condition[]; onClearAll: () => void; likable: boolean };

export function SceneGrid({ scenes, media, views, uses, selected, onPick, ensureThumbs, conditions, onClearAll, likable }: Props) {
  return (
    <div className="scene-grid-wrap">
      {conditions.length > 0 && (
        <div className="conds">
          <span className="meta">거른 조건</span>
          {conditions.map((c) => <button key={c.key} type="button" className="chip on" onClick={c.clear} aria-label={`${c.label} 조건 지우기`}><span className="ell">{c.label}</span><CloseIcon /></button>)}
          <button type="button" className="btn ghost sm" onClick={onClearAll}>모두 지우기</button>
        </div>
      )}
      {scenes.length === 0
        ? <div className="empty"><span className="meta">맞는 씬이 없어요</span></div>
        : (
          <div className="scene-grid">
            {scenes.map((scene) => {
              const source = media.get(scene.media);
              return (
                <SceneTile
                  key={scene.id} scene={scene} views={views.get(scene.media)} ensureThumbs={ensureThumbs} likable={likable} size="lg" selected={scene.id === selected} used={uses.has(scene.id) ? '씀' : null} onPick={() => onPick(scene)}
                  caption={source && <span className="tile-src meta"><Person by={source.uploaded_by} /><span className="ell">{source.name}</span></span>}
                />
              );
            })}
          </div>
        )}
    </div>
  );
}
