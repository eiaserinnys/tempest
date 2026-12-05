import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { PlusIcon, SearchIcon, VideoIcon, WarnIcon } from '../icons';
import { sceneClip, sceneLength } from '../library/data';
import { ClipPlayer } from '../library/scene-detail';
import { SCENE_DRAG, SceneTile, TileSkeleton } from '../library/scene-tile';
import { Switch } from '../ui/controls';
import { Picker } from '../ui/picker';

type Filter = { text: string; tag: string | null; source: string | null; used: Map<string, number>; showUsed: boolean; fit: number | null };
type Props = {
  scenes: Scene[] | null; failed: boolean; onRetry: () => void; views: Map<string, MediaViews>; used: Map<string, number>; text: string; onText: (text: string) => void;
  tags: string[]; picked: string | null; onTag: (tag: string | null) => void; showUsed: boolean; onShowUsed: (on: boolean) => void;
  source: string | null; onSource: (media: string | null) => void; nameOf: (media: string) => string;
  fit: number | null; onClearFit: () => void; onPlace: (scene: Scene) => void; onDrag?: (scene: Scene | null) => void; canEdit: boolean;
};

export function drawerScenes(scenes: Scene[], f: Filter) {
  const needle = f.text.trim().toLowerCase();
  const list = scenes.filter((s) => (!f.source || s.media === f.source) && (f.showUsed || !f.used.has(s.id)) && (!f.tag || s.tags.includes(f.tag))
    && (!needle || (s.label ?? '').toLowerCase().includes(needle) || s.tags.some((t) => t.toLowerCase().includes(needle)))
    && (f.fit === null || sceneLength(s) >= f.fit * 0.8));
  if (f.fit !== null) return list.sort((a, b) => Math.abs(sceneLength(a) - f.fit!) - Math.abs(sceneLength(b) - f.fit!));
  return f.source ? list.sort((a, b) => sec(a.in_t) - sec(b.in_t)) : list;
}

function SourcePicker({ scenes, source, nameOf, onSource }: { scenes: Scene[] | null; source: string | null; nameOf: (media: string) => string; onSource: (media: string | null) => void }) {
  const counts = new Map<string, number>();
  for (const scene of scenes ?? []) counts.set(scene.media, (counts.get(scene.media) ?? 0) + 1);
  const row = (name: string, count: number | null) => <><span className="grow ell" title={name}>{name}</span>{count !== null && <span className="meta picker-n">{count}</span>}</>;
  const options = [{ id: '', content: row('모든 소스', scenes?.length ?? null) }, ...[...counts].sort(([a], [b]) => nameOf(a).localeCompare(nameOf(b), 'ko', { numeric: true })).map(([id, count]) => ({ id, content: row(nameOf(id), count) }))];
  return <Picker listLabel="소스" buttonLabel={`소스 ${source ? nameOf(source) : '모든 소스'}`} icon={<VideoIcon />} options={options} value={source ?? ''} onChange={(id) => onSource(id || null)} />;
}

function fitPreview(drawer: HTMLElement, grid: HTMLElement, tileHeight: number, rows: number, fitted: { current: number }) {
  const bar = drawer.querySelector<HTMLElement>('.drawer-preview .clip-bar');
  if (!bar) return;
  const was = drawer.hasAttribute('data-low');
  drawer.removeAttribute('data-low');
  const style = getComputedStyle(drawer);
  const head = grid.getBoundingClientRect().top - drawer.getBoundingClientRect().top + drawer.scrollTop;
  const reserved = tileHeight * rows + parseFloat(getComputedStyle(grid).rowGap) * (rows - 1);
  const stacked = drawer.clientHeight - head - reserved - bar.offsetHeight - parseFloat(style.rowGap) - parseFloat(style.paddingBottom);
  const low = stacked < parseFloat(style.getPropertyValue('--ctl-h')) * 2 + parseFloat(style.getPropertyValue('--sp-1'));
  drawer.toggleAttribute('data-low', low);
  if (low !== was || (low && drawer.clientHeight !== fitted.current)) drawer.querySelector('.scene-tile.on')?.scrollIntoView({ block: 'nearest' });
  fitted.current = drawer.clientHeight;
}

export function SceneDrawer(p: Props) {
  const [chosen, setChosen] = useState<string | null>(null);
  const clicked = useRef<{ scene: Scene; x: number; y: number } | null>(null);
  const shown = useRef<HTMLElement>(null);
  useEffect(() => {
    const preview = shown.current;
    preview?.parentElement?.querySelector('.scene-tile.on')?.scrollIntoView({ block: 'nearest' });
    preview?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);
  const list = drawerScenes(p.scenes ?? [], { text: p.text, tag: p.picked, source: p.source, used: p.used, showUsed: p.showUsed, fit: p.fit });
  const current = p.scenes?.find((s) => s.id === chosen) ?? null;
  const failed = p.failed && p.scenes === null;
  const grid = useRef<HTMLDivElement>(null);
  const firstId = list[0]?.id;
  const fitted = useRef(0);
  useLayoutEffect(() => {
    const el = grid.current;
    const drawer = el?.parentElement;
    const tile = el?.querySelector('.scene-tile');
    if (!el || !drawer || !tile) return;
    const watch = new ResizeObserver(() => {
      const height = tile.getBoundingClientRect().height;
      const rows = getComputedStyle(el).gridTemplateColumns.split(' ').length > 1 ? 2 : 1;
      el.style.setProperty('--tile-h', `${height}px`);
      el.style.setProperty('--tile-rows', `${rows}`);
      fitPreview(drawer, el, height, rows, fitted);
    });
    watch.observe(tile);
    watch.observe(drawer);
    return () => watch.disconnect();
  }, [firstId, current?.id]);
  const retry = (event: MouseEvent) => { event.currentTarget.closest('.drawer')?.querySelector<HTMLElement>('.picker-btn')?.focus(); p.onRetry(); };
  const key = (scene: Scene) => (event: KeyboardEvent) => { if (event.key === 'Enter' && p.canEdit) { event.preventDefault(); p.onPlace(scene); } };
  const pick = (scene: Scene) => (event: MouseEvent) => {
    if (event.detail > 0) clicked.current = { scene, x: event.clientX, y: event.clientY };
    setChosen(chosen === scene.id ? null : scene.id);
  };
  const secondClick = (event: MouseEvent) => {
    const first = clicked.current;
    if (event.detail < 2 || !first || Math.hypot(event.clientX - first.x, event.clientY - first.y) > 8) { clicked.current = null; return; }
    event.preventDefault(); event.stopPropagation();
    setChosen(first.scene.id);
    if (event.detail === 2 && p.canEdit) p.onPlace(first.scene);
  };
  return (
    <aside className="panel drawer" aria-label="씬 서랍" onClickCapture={secondClick}>
      <SourcePicker scenes={p.scenes} source={p.source} nameOf={p.nameOf} onSource={(media) => { setChosen(null); p.onSource(media); }} />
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
        {p.scenes !== null && <span className="meta">씬 {list.length}</span>}
        {p.fit !== null && <button type="button" className="chip on" onClick={p.onClearFit}>{p.fit.toFixed(1)}초 칸에 맞춤 ×</button>}
        <span className="sp" />
        <Switch checked={p.showUsed} onChange={p.onShowUsed} label="쓴 씬 표시" />
      </div>
      <div ref={grid} className="drawer-grid">
        {failed && <div className="pv-feedback" role="alert"><span className="badge"><WarnIcon />씬을 불러오지 못했어요</span><button type="button" className="btn" onClick={retry}>다시 시도</button></div>}
        {p.scenes === null && !failed && [0, 1, 2, 3].map((n) => <TileSkeleton key={n} />)}
        {p.scenes !== null && list.length === 0 && <span className="meta drawer-empty">맞는 씬이 없어요</span>}
        {list.map((scene) => {
          const beat = p.used.get(scene.id);
          return (
            <SceneTile key={scene.id} scene={scene} views={p.views.get(scene.media)} selected={scene.id === chosen} used={beat !== undefined ? (beat > 0 ? `비트 ${beat}` : '씀') : null} onPick={pick(scene)} onKeyDown={key(scene)}
              onDragStart={p.canEdit ? (event) => { event.dataTransfer.setData(SCENE_DRAG, scene.id); event.dataTransfer.effectAllowed = 'copy'; p.onDrag?.(scene); } : undefined}
              onDragEnd={() => p.onDrag?.(null)} />
          );
        })}
      </div>
      {current && (
        <section ref={shown} className="drawer-preview" aria-label="장면 미리보기">
          <ClipPlayer key={current.id} url={sceneClip(p.views, current)} length={sceneLength(current)} fps={null}
            action={p.canEdit && <button type="button" className="btn primary" onClick={() => p.onPlace(current)}><PlusIcon />넣기</button>} />
        </section>
      )}
    </aside>
  );
}
