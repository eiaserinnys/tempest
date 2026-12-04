import type { KeyboardEvent } from 'react';
import { sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { SearchIcon } from '../icons';
import { SCENE_DRAG, SceneTile, TileSkeleton } from '../library/scene-tile';
import { Switch } from '../ui/controls';

type Props = {
  scenes: Scene[] | null; views: Map<string, MediaViews>; used: Map<string, number>; text: string; onText: (text: string) => void;
  tags: string[]; picked: string | null; onTag: (tag: string | null) => void; showUsed: boolean; onShowUsed: (on: boolean) => void;
  fit: number | null; onClearFit: () => void; selected: string | null; onPick: (scene: Scene) => void; onPlace: (scene: Scene) => void; canEdit: boolean;
};

export function SceneDrawer(p: Props) {
  const needle = p.text.trim().toLowerCase();
  const list = (p.scenes ?? []).filter((s) => (p.showUsed || !p.used.has(s.id)) && (!p.picked || s.tags.includes(p.picked))
    && (!needle || (s.label ?? '').toLowerCase().includes(needle) || s.tags.some((t) => t.toLowerCase().includes(needle)))
    && (p.fit === null || sec(s.out_t) - sec(s.in_t) >= p.fit * 0.8))
    .sort((a, b) => (p.fit === null ? 0 : Math.abs(sec(a.out_t) - sec(a.in_t) - p.fit) - Math.abs(sec(b.out_t) - sec(b.in_t) - p.fit)));
  const key = (scene: Scene) => (event: KeyboardEvent) => { if (event.key === 'Enter' && p.canEdit) { event.preventDefault(); p.onPlace(scene); } };
  return (
    <aside className="panel drawer" aria-label="씬 서랍">
      <label className="input search">
        <SearchIcon />
        <input type="search" aria-label="씬 찾기" placeholder="씬 찾기" value={p.text} onChange={(e) => p.onText(e.target.value)} />
      </label>
      {p.tags.length > 0 && (
        <div className="chips one-line">
          {p.tags.map((tag) => <button key={tag} type="button" className={p.picked === tag ? 'chip on' : 'chip'} aria-pressed={p.picked === tag} onClick={() => p.onTag(p.picked === tag ? null : tag)}><span className="ell">{tag}</span></button>)}
        </div>
      )}
      <div className="drawer-meta">
        <span className="meta">씬 {list.length}</span>
        {p.fit !== null && <button type="button" className="chip on" onClick={p.onClearFit}>{p.fit.toFixed(1)}초 칸에 맞춤 ×</button>}
        <span className="sp" />
        <Switch checked={p.showUsed} onChange={p.onShowUsed} label="쓴 씬 표시" />
      </div>
      <div className="drawer-grid">
        {p.scenes === null && [0, 1, 2, 3].map((n) => <TileSkeleton key={n} />)}
        {p.scenes !== null && list.length === 0 && <span className="meta drawer-empty">맞는 씬이 없어요</span>}
        {list.map((scene) => {
          const beat = p.used.get(scene.id);
          return (
            <SceneTile key={scene.id} scene={scene} views={p.views.get(scene.media)} selected={scene.id === p.selected} used={beat !== undefined ? (beat > 0 ? `비트 ${beat}` : '씀') : null} onPick={() => p.onPick(scene)} onKeyDown={key(scene)}
              onDragStart={p.canEdit ? (event) => { event.dataTransfer.setData(SCENE_DRAG, scene.id); event.dataTransfer.effectAllowed = 'copy'; } : undefined} />
          );
        })}
      </div>
    </aside>
  );
}
