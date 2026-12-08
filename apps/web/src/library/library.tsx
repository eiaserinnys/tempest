import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, type RefObject } from 'react';
import { Splitter } from '../ui/splitter';
import { api, type Me, type Media } from '../api';
import type { Catalog } from '../catalog';
import { likes, useLikeNotice } from '../doc/likes';
import { sec } from '../doc/time';
import type { Scene } from '../doc/types';
import { useAsync } from '../hooks';
import { GridIcon, RetryIcon, RowsIcon, SearchIcon, UploadIcon } from '../icons';
import { followLink, libraryPath, navigate, parseRoute, projectPath, useSearch } from '../router';
import { LoadError } from '../screens/projects';
import { useRadioGroup } from '../screens/radio';
import { personName, usePeople } from '../people';
import { NoticeBar } from '../ui/controls';
import { DownloadUsed } from './download-used';
import { LENGTHS, matchScene, useLibraryData, useProjectLibrary, type SceneFilter } from './data';
import { LibraryFilters, SortControl } from './filters';
import { librarySources, sortScenes, sortSources, uploadedWithin } from './model';
import { PickBar, PickToggle } from './pick';
import { SceneDetail } from './scene-detail';
import { SceneGrid, type Condition } from './scene-grid';
import { TileSkeleton } from './scene-tile';
import { SourceRows } from './source-rows';
import { readViewState, resolveLibraryRouteState, saveViewState, viewStateByCategory, type LibraryView, type LibraryViewState } from './state';

const VIEWS = ['sources', 'scenes'] as const;
type Props = { me: Me; catalog: Catalog; onRetry: () => void };
const SCOPE_KEY = 'tempest:library:scope';
function readScope() {
  try { return localStorage.getItem(SCOPE_KEY); } catch { return null; }
}
function saveScope(id: string) {
  try { localStorage.setItem(SCOPE_KEY, id); } catch { return; }
}

function useScrollMemory(root: RefObject<HTMLElement | null>, category: string | null, ready: boolean) {
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!category || !ready || shown.current === category) return;
    const returning = shown.current === null;
    shown.current = category;
    const list = root.current!.querySelector('.lib-scroll')!;
    if (!returning) { list.scrollTop = 0; return; }
    const { scrollTop, sideScrollTop, windowScrollY } = readViewState(category);
    list.scrollTop = scrollTop;
    root.current!.querySelector('.lib-side')!.scrollTop = sideScrollTop;
    if (!windowScrollY) return;
    const restoreWindow = () => { if (parseRoute(location.pathname).name === 'library') window.scrollTo(0, windowScrollY); };
    restoreWindow();
    requestAnimationFrame(restoreWindow);
  }, [root, category, ready]);
  useEffect(() => {
    const record = () => {
      const list = root.current?.querySelector('.lib-scroll');
      const side = root.current?.querySelector('.lib-side');
      if (!list || !side || !category || shown.current !== category || parseRoute(location.pathname).name !== 'library') return;
      saveViewState(category, { scrollTop: list.scrollTop, sideScrollTop: side.scrollTop, windowScrollY: window.scrollY });
    };
    window.addEventListener('scroll', record, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', record, { capture: true });
  }, [root, category]);
}

export function LibrarySkeleton() {
  return (
    <main className="lib" aria-busy="true" aria-label="불러오는 중">
      <aside className="panel lib-side"><span className="skeleton line" /><span className="skeleton line short" /><span className="skeleton line" /></aside>
      <section className="panel lib-main">
        <div className="lib-bar"><span className="skeleton line" /></div>
        <div className="src-rows"><div className="src-row"><div className="src-head"><span className="skeleton line short" /></div><div className="src-strip">{[0, 1, 2, 3].map((n) => <TileSkeleton key={n} />)}</div></div></div>
      </section>
      <aside className="panel lib-detail empty-detail"><span className="thumb-blank big skeleton" /></aside>
    </main>
  );
}

export function LibraryScreen({ me, catalog, onRetry }: Props) {
  const search = useSearch();
  const ready = catalog.status === 'ready' ? catalog : null;
  const remembered = useMemo(readScope, [search.toString()]);
  const category = search.get('scope') ?? ready?.categories.find((c) => c.id === remembered)?.id ?? ready?.categories.find((c) => ready.projects.some((p) => p.category_id === c.id))?.id ?? ready?.categories[0]?.id ?? null;
  const route = resolveLibraryRouteState(search, category ? viewStateByCategory.get(category) : undefined);
  const view = route.view;
  const projects = useMemo(() => ready?.projects.filter((p) => p.category_id === category) ?? [], [ready, category]);
  const { data, jobs, retry, editScene, reprocess, dismiss, ensureThumbs } = useLibraryData(category);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const { unchecked, hidden, length, tags, text, processing, selectedId, within, order, unpickedOnly } = readViewState(category);
  const keep = (patch: Partial<LibraryViewState>) => { if (!category) return; saveViewState(category, patch); redraw(); };
  const select = (scene: Scene) => keep({ selectedId: scene.id });
  usePeople();
  const likeNotice = useLikeNotice();
  const canPick = me.role !== 'worker';
  const target = canPick ? projects.find((p) => p.id === route.to) : undefined;
  const library = useProjectLibrary(target?.id ?? null);
  const hidingPicked = Boolean(target) && library.status === 'ready' && unpickedOnly;
  const root = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);
  const pressed = useRef<{ id: string; at: number } | null>(null);
  useScrollMemory(root, category, Boolean(ready) && data.status === 'ready');

  const go = (next: { view?: LibraryView; to?: string }) => {
    const { view: shownView, to } = { view, to: target?.id, ...next };
    if (category) saveViewState(category, { view: shownView, to: to || null });
    navigate(libraryPath({ ...(category ? { scope: category } : {}), ...(shownView === 'scenes' ? { view: shownView } : {}), ...(to ? { to } : {}) }), true);
  };
  const viewRadio = useRadioGroup(VIEWS, view, (next) => go({ view: next }));
  useEffect(() => { if (category) saveViewState(category, { view, to: route.to }); }, [category, view, route.to]);
  const addressBehind = (view === 'scenes' && search.get('view') !== 'scenes') || Boolean(target && search.get('to') !== target.id);
  useEffect(() => { if (addressBehind) go({}); }, [addressBehind]);

  const checked = new Set(projects.filter((p) => !unchecked.has(p.id)).map((p) => p.id));
  const now = Date.now();
  const sources = sortSources(librarySources(data.media, { projects: checked, uploaders: null, processing })
    .filter((m) => !hidden.has(m.uploaded_by) && uploadedWithin(m, within, now) && !(hidingPicked && library.used.has(m.id))), order.sort, order.dir);
  const mediaById = new Map<string, Media>(data.media.map((m) => [m.id, m]));
  const filter: SceneFilter = { text, tags, length, media: new Set(sources.map((m) => m.id)) };
  const band = LENGTHS[length];
  const needle = text.trim();
  const searched = useAsync(() => (view === 'scenes' && category ? api.searchScenes({ category, tags, text: needle, minLen: band.min, maxLen: band.max }) : Promise.resolve(null)), [view, category, tags.join(','), needle, length, data.scenes]);
  const shownScenes = data.scenes.filter((s) => matchScene(s, filter, mediaById.get(s.media)?.name ?? ''));
  const found = searched.state.status === 'ready' ? searched.state.value?.filter((s) => filter.media.has(s.media)) : undefined;
  const foundIds = new Set(found?.map((s) => s.id));
  const gridScenes = sortScenes(found ? [...found, ...shownScenes.filter((s) => !foundIds.has(s.id))] : shownScenes, mediaById, order.sort, order.dir);
  const byMedia = new Map<string, Scene[]>();
  for (const s of shownScenes) byMedia.set(s.media, [...(byMedia.get(s.media) ?? []), s]);
  const filtering = Boolean(needle || tags.length || length !== 'all');
  const rows = filtering ? sources.filter((m) => byMedia.has(m.id) || m.name.toLowerCase().includes(needle.toLowerCase()) && !tags.length && length === 'all') : sources;

  const selected = data.scenes.find((s) => s.id === selectedId) ?? null;
  const siblings = selected ? data.scenes.filter((s) => s.media === selected.media).sort((a, b) => sec(a.in_t) - sec(b.in_t)) : [];
  const at = selected ? siblings.findIndex((s) => s.id === selected.id) : -1;
  const neighbors = at >= 0 ? siblings.slice(Math.max(0, at - 1), at + 2) : [];

  const countBy = (key: (m: Media) => string, list: Media[]) => { const map = new Map<string, number>(); for (const m of list) map.set(key(m), (map.get(key(m)) ?? 0) + 1); return map; };
  const inScope = data.media.filter((m) => m.kind === 'video' && m.status !== 'uploading' && m.status !== 'trashed');
  const byName = new Map<string, { bys: string[]; count: number }>();
  for (const [by, count] of countBy((m) => m.uploaded_by, inScope)) {
    const group = byName.get(personName(by)) ?? { bys: [], count: 0 };
    byName.set(personName(by), { bys: [...group.bys, by], count: group.count + count });
  }
  const uploaders = [...byName.values()];
  const tagCounts = new Map<string, number>();
  for (const s of data.scenes) if (filter.media.has(s.media)) for (const tag of s.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  const conditions: Condition[] = [
    ...(needle ? [{ key: 'text', label: `찾기: ${needle}`, clear: () => keep({ text: '' }) }] : []),
    ...tags.map((tag) => ({ key: `tag:${tag}`, label: tag, clear: () => keep({ tags: tags.filter((t) => t !== tag) }) })),
    ...(length !== 'all' ? [{ key: 'len', label: band.label, clear: () => keep({ length: 'all' }) }] : []),
  ];
  const single = checked.size === 1 ? [...checked][0] : null;
  const narrowed = filtering || within !== 'all' || hidingPicked;
  const toggleFor = target ? (media: Media) => <PickToggle library={library} mediaId={media.id} /> : null;

  useLayoutEffect(() => {
    const was = pressed.current;
    if (!was || library.pending.has(was.id)) return;
    pressed.current = null;
    if (rows.some((m) => m.id === was.id) || document.activeElement !== document.body) return;
    const next = main.current?.querySelectorAll<HTMLElement>('.src-head .pick-toggle');
    (next?.[Math.min(was.at, next.length - 1)] ?? main.current?.querySelector<HTMLElement>('input[type=search]'))?.focus();
  });

  if (catalog.status === 'error') return <main className="lib solo"><section className="panel lib-main"><LoadError message="프로젝트 목록을 불러오지 못했어요" onRetry={onRetry} /></section></main>;
  if (!ready || !category) return ready ? <main className="lib solo"><section className="panel lib-main"><div className="empty"><span className="t">대분류가 없어요</span></div></section></main> : <LibrarySkeleton />;

  return (
    <main ref={root} className="lib">
      <LibraryFilters
        categories={ready.categories} allProjects={ready.projects} category={category}
        onCategory={(id) => { saveScope(id); navigate(libraryPath({ scope: id, ...(view === 'scenes' && !viewStateByCategory.has(id) ? { view } : {}) }), true); }}
        projects={projects} checked={checked} projectCounts={countBy((m) => m.project_id, inScope)}
        onProject={(id, on) => { const next = new Set(unchecked); if (on) next.delete(id); else next.add(id); keep({ unchecked: next }); }}
        uploaders={uploaders.map((group) => [group.bys[0], group.count])} hidden={new Set(uploaders.filter((group) => group.bys.every((by) => hidden.has(by))).map((group) => group.bys[0]))}
        onUploader={(rep, on) => {
          const next = new Set(hidden);
          for (const by of uploaders.find((group) => group.bys[0] === rep)?.bys ?? [rep]) { if (on) next.delete(by); else next.add(by); }
          keep({ hidden: next });
        }}
        within={within} onWithin={(next) => keep({ within: next })}
        unpickedOnly={target && library.status !== 'error' ? unpickedOnly : null} onUnpickedOnly={(on) => keep({ unpickedOnly: on })}
        length={length} onLength={(band) => keep({ length: band })} tags={[...tagCounts].sort((a, b) => b[1] - a[1])} picked={tags}
        onTag={(tag) => keep({ tags: tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag] })} processing={processing} onProcessing={(on) => keep({ processing: on })}
      />
      <Splitter screen="library" name="left" label="라이브러리 거르기 크기" target=".lib-side" neighbor=".lib-main" variable="--split-left" edge="end" min={220} neighborMin={360} />
      <section ref={main} className="panel lib-main" aria-label="라이브러리">
        <div className="lib-bar">
          <label className="input search">
            <SearchIcon />
            <input type="search" aria-label="라벨, 태그, 파일 찾기" placeholder="라벨, 태그, 파일" value={text} onChange={(e) => keep({ text: e.target.value })} />
          </label>
          <div className="seg" role="radiogroup" aria-label="보기">
            <button type="button" className={view === 'sources' ? 'on' : undefined} {...viewRadio('sources')}><RowsIcon />소스별<span className="n">{data.status === 'ready' && rows.length}</span></button>
            <button type="button" className={view === 'scenes' ? 'on' : undefined} {...viewRadio('scenes')}><GridIcon />씬 격자<span className="n">{data.status === 'ready' && (view === 'scenes' ? gridScenes.length : shownScenes.length)}</span></button>
          </div>
          <SortControl order={order} onOrder={(next) => keep({ order: next })} />
          {single && (
            <div className="row g3 lib-actions">
              <DownloadUsed key={single} projectId={single} />
              {me.role !== 'worker' && <a className="btn" href={projectPath(single)} onClick={followLink}><UploadIcon />올리기</a>}
            </div>
          )}
          {canPick && <PickBar projects={projects} target={target} onTarget={(to) => go({ to })} library={library} shown={rows.map((m) => m.id)} />}
          <NoticeBar notice={library.notice ?? likeNotice ?? data.notice} onClose={library.notice ? library.dismiss : likeNotice ? likes.dismiss : dismiss}>
            {library.loadFailed && <button type="button" className="btn" onClick={library.retry}><RetryIcon />다시 시도</button>}
          </NoticeBar>
        </div>
        <div className="lib-scroll">
          {data.status === 'loading' && <div className="src-rows"><div className="src-row"><div className="src-head"><span className="skeleton line short" /></div><div className="src-strip">{[0, 1, 2, 3].map((n) => <TileSkeleton key={n} />)}</div></div></div>}
          {data.status === 'error' && <LoadError message="소스와 씬을 불러오지 못했어요" onRetry={retry} />}
          {data.status === 'ready' && rows.length === 0 && view === 'sources' && <div className="empty"><span className="t">{narrowed ? '맞는 소스가 없어요' : '아직 올린 소스가 없어요'}</span>{single && !narrowed && <a className="btn" href={projectPath(single)} onClick={followLink}><UploadIcon />올리기</a>}</div>}
          {data.status === 'ready' && view === 'sources' && <SourceRows likable={canPick} ensureThumbs={ensureThumbs} action={toggleFor} onActionPress={(m) => { pressed.current = { id: m.id, at: rows.findIndex((r) => r.id === m.id) }; }} sources={rows} scenes={byMedia} views={data.views} jobs={jobs} detecting={data.detecting} uses={data.uses} selected={selectedId} onPick={select} onReprocess={me.role === 'worker' ? null : (m) => void reprocess(m.id)} />}
          {data.status === 'ready' && view === 'scenes' && <SceneGrid likable={canPick} ensureThumbs={ensureThumbs} scenes={gridScenes} media={mediaById} views={data.views} uses={data.uses} selected={selectedId} onPick={select} conditions={conditions} onClearAll={() => keep({ text: '', tags: [], length: 'all' })} />}
        </div>
      </section>
      <Splitter screen="library" name="right" label="라이브러리 상세 크기" target=".lib-detail" neighbor=".lib-main" variable="--split-right" edge="start" min={300} neighborMin={360} />
      <SceneDetail ensureThumbs={ensureThumbs} scene={selected} media={selected ? mediaById.get(selected.media) : undefined} views={data.views} uses={selected ? data.uses.get(selected.id) ?? [] : []} neighbors={neighbors} canEdit={canPick} pick={target && selected ? <PickToggle library={library} mediaId={selected.media} addLabel="이 소스 담기" /> : null} onPick={select} onEdit={editScene} />
    </main>
  );
}
