import { useEffect, useMemo, useState } from 'react';
import { Splitter } from '../ui/splitter';
import { api, type Me, type Media } from '../api';
import type { Catalog } from '../catalog';
import { sec } from '../doc/time';
import type { Scene } from '../doc/types';
import { useAsync } from '../hooks';
import { GridIcon, RowsIcon, SearchIcon, UploadIcon } from '../icons';
import { followLink, libraryPath, navigate, projectPath, useSearch } from '../router';
import { LoadError } from '../screens/projects';
import { useRadioGroup } from '../screens/radio';
import { NoticeBar } from '../ui/controls';
import { DownloadUsed } from './download-used';
import { LENGTHS, matchScene, useLibraryData, type LengthBand, type SceneFilter } from './data';
import { LibraryFilters } from './filters';
import { librarySources } from './model';
import { SceneDetail } from './scene-detail';
import { SceneGrid, type Condition } from './scene-grid';
import { TileSkeleton } from './scene-tile';
import { SourceRows } from './source-rows';

type View = 'sources' | 'scenes';
const VIEWS = ['sources', 'scenes'] as const;
type Props = { me: Me; catalog: Catalog; onRetry: () => void };
const SCOPE_KEY = 'tempest:library:scope';
function readScope() {
  try { return localStorage.getItem(SCOPE_KEY); } catch { return null; }
}
function saveScope(id: string) {
  try { localStorage.setItem(SCOPE_KEY, id); } catch { return; }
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
  const view: View = search.get('view') === 'scenes' ? 'scenes' : 'sources';
  const projects = useMemo(() => ready?.projects.filter((p) => p.category_id === category) ?? [], [ready, category]);
  const { data, jobs, retry, editScene, reprocess, dismiss } = useLibraryData(category, projects);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [length, setLength] = useState<LengthBand>('all');
  const [tags, setTags] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [processing, setProcessing] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => { setUnchecked(new Set()); setSelectedId(null); }, [category]);

  const go = (params: Record<string, string>) => navigate(libraryPath({ ...(category ? { scope: category } : {}), ...(view === 'scenes' ? { view } : {}), ...params }), true);
  const viewRadio = useRadioGroup(VIEWS, view, (next) => go({ view: next === 'scenes' ? 'scenes' : '' }));

  const checked = new Set(projects.filter((p) => !unchecked.has(p.id)).map((p) => p.id));
  const sources = librarySources(data.media, { projects: checked, uploaders: null, processing }).filter((m) => !hidden.has(m.uploaded_by));
  const mediaById = new Map<string, Media>(data.media.map((m) => [m.id, m]));
  const filter: SceneFilter = { text, tags, length, media: new Set(sources.map((m) => m.id)) };
  const band = LENGTHS[length];
  const needle = text.trim();
  const searched = useAsync(() => (view === 'scenes' && category ? api.searchScenes({ category, tags, text: needle, minLen: band.min, maxLen: band.max }) : Promise.resolve(null)), [view, category, tags.join(','), needle, length, data.scenes]);
  const shownScenes = data.scenes.filter((s) => matchScene(s, filter, mediaById.get(s.media)?.name ?? ''));
  const gridScenes = searched.state.status === 'ready' && searched.state.value
    ? searched.state.value.filter((s) => filter.media.has(s.media) || (needle && mediaById.get(s.media)?.name.includes(needle))) : shownScenes;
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
  const tagCounts = new Map<string, number>();
  for (const s of data.scenes) if (filter.media.has(s.media)) for (const tag of s.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  const conditions: Condition[] = [
    ...(needle ? [{ key: 'text', label: `찾기: ${needle}`, clear: () => setText('') }] : []),
    ...tags.map((tag) => ({ key: `tag:${tag}`, label: tag, clear: () => setTags(tags.filter((t) => t !== tag)) })),
    ...(length !== 'all' ? [{ key: 'len', label: band.label, clear: () => setLength('all') }] : []),
  ];
  const single = checked.size === 1 ? [...checked][0] : null;

  if (catalog.status === 'error') return <main className="lib solo"><section className="panel lib-main"><LoadError message="프로젝트 목록을 불러오지 못했어요" onRetry={onRetry} /></section></main>;
  if (!ready || !category) return ready ? <main className="lib solo"><section className="panel lib-main"><div className="empty"><span className="t">대분류가 없어요</span></div></section></main> : <LibrarySkeleton />;

  return (
    <main className="lib">
      <LibraryFilters
        categories={ready.categories} allProjects={ready.projects} category={category}
        onCategory={(id) => { saveScope(id); navigate(libraryPath({ scope: id, ...(view === 'scenes' ? { view } : {}) }), true); }}
        projects={projects} checked={checked} projectCounts={countBy((m) => m.project_id, inScope)}
        onProject={(id, on) => setUnchecked((old) => { const next = new Set(old); if (on) next.delete(id); else next.add(id); return next; })}
        uploaders={[...countBy((m) => m.uploaded_by, inScope)]} hidden={hidden}
        onUploader={(by, on) => setHidden((old) => { const next = new Set(old); if (on) next.delete(by); else next.add(by); return next; })}
        length={length} onLength={setLength} tags={[...tagCounts].sort((a, b) => b[1] - a[1])} picked={tags}
        onTag={(tag) => setTags(tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag])} processing={processing} onProcessing={setProcessing}
      />
      <Splitter screen="library" name="left" label="라이브러리 거르기 크기" target=".lib-side" neighbor=".lib-main" variable="--split-left" edge="end" min={220} neighborMin={360} />
      <section className="panel lib-main" aria-label="라이브러리">
        <div className="lib-bar">
          <label className="input search">
            <SearchIcon />
            <input type="search" aria-label="라벨, 태그, 파일 찾기" placeholder="라벨, 태그, 파일" value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="seg" role="radiogroup" aria-label="보기">
            <button type="button" className={view === 'sources' ? 'on' : undefined} {...viewRadio('sources')}><RowsIcon />소스별{data.status === 'ready' && <span className="n">{rows.length}</span>}</button>
            <button type="button" className={view === 'scenes' ? 'on' : undefined} {...viewRadio('scenes')}><GridIcon />씬 격자{data.status === 'ready' && <span className="n">{view === 'scenes' ? gridScenes.length : shownScenes.length}</span>}</button>
          </div>
          {single && (
            <div className="row g3 lib-actions">
              <DownloadUsed key={single} projectId={single} />
              {me.role !== 'worker' && <a className="btn" href={projectPath(single)} onClick={followLink}><UploadIcon />올리기</a>}
            </div>
          )}
          <NoticeBar notice={data.notice} onClose={dismiss} />
        </div>
        <div className="lib-scroll">
          {data.status === 'loading' && <div className="src-rows"><div className="src-row"><div className="src-head"><span className="skeleton line short" /></div><div className="src-strip">{[0, 1, 2, 3].map((n) => <TileSkeleton key={n} />)}</div></div></div>}
          {data.status === 'error' && <LoadError message="소스와 씬을 불러오지 못했어요" onRetry={retry} />}
          {data.status === 'ready' && rows.length === 0 && view === 'sources' && <div className="empty"><span className="t">{filtering ? '맞는 소스가 없어요' : '아직 올린 소스가 없어요'}</span>{single && !filtering && <a className="btn" href={projectPath(single)} onClick={followLink}><UploadIcon />올리기</a>}</div>}
          {data.status === 'ready' && view === 'sources' && <SourceRows sources={rows} scenes={byMedia} views={data.views} jobs={jobs} uses={data.uses} selected={selectedId} onPick={(s) => setSelectedId(s.id)} onReprocess={me.role === 'worker' ? null : (m) => void reprocess(m.id)} />}
          {data.status === 'ready' && view === 'scenes' && <SceneGrid scenes={gridScenes} media={mediaById} views={data.views} uses={data.uses} selected={selectedId} onPick={(s) => setSelectedId(s.id)} conditions={conditions} onClearAll={() => { setText(''); setTags([]); setLength('all'); }} />}
        </div>
      </section>
      <Splitter screen="library" name="right" label="라이브러리 상세 크기" target=".lib-detail" neighbor=".lib-main" variable="--split-right" edge="start" min={300} neighborMin={360} />
      <SceneDetail scene={selected} media={selected ? mediaById.get(selected.media) : undefined} views={data.views} uses={selected ? data.uses.get(selected.id) ?? [] : []} neighbors={neighbors} canEdit={me.role !== 'worker'} onPick={(s) => setSelectedId(s.id)} onEdit={editScene} />
    </main>
  );
}
