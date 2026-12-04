import { useCallback, useRef, useState } from 'react';
import { api, type Category, type Me, type Project, type ProjectKind } from '../api';
import type { Catalog } from '../catalog';
import { ChevronIcon, PencilIcon, PlusIcon, SearchIcon, WarnIcon } from '../icons';
import { KIND_ORDER, KINDS } from '../kinds';
import { InlineEdit, useRestoringFocus } from './inline-edit';
import { NewProjectPop, type Draft } from './new-project';
import { ProjectCard } from './project-card';
import { useRadioGroup } from './radio';

const KIND_FILTERS = ['all', ...KIND_ORDER] as const;

type Props = { me: Me; catalog: Catalog; onRetry: () => void; onChanged: () => Promise<void> };

export function ProjectsScreen({ me, catalog, onRetry, onChanged }: Props) {
  const [kind, setKind] = useState<ProjectKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const kindRadio = useRadioGroup(KIND_FILTERS, kind, setKind);
  const canProject = me.role !== 'worker';
  const canCategory = me.role === 'director';
  const ready = catalog.status === 'ready' ? catalog : null;
  const closePop = useCallback((keep: boolean) => {
    setCreating(false);
    if (!keep) setDraft(null);
    opener.current?.focus();
  }, []);
  const needle = query.trim().toLowerCase();
  const found = (ready?.projects ?? []).filter((p) => !needle || p.title.toLowerCase().includes(needle));
  const visible = found.filter((p) => kind === 'all' || p.kind === kind);
  const filtering = kind !== 'all' || Boolean(needle);
  const categories = ready?.categories ?? [];
  const openDraft = draft && categories.some((c) => c.id === draft.categoryId) ? draft : { title: '', categoryId: categories[0]?.id ?? '', kind: 'trailer' as const };

  return (
    <main className="proj-page">
      <section className="panel proj">
        <div className="proj-bar">
          <h1 className="panel-title page-title">프로젝트</h1>
          <div className="seg-box">
            <div className="seg wrap" role="radiogroup" aria-label="종류">
              {KIND_FILTERS.map((key) => (
                <button key={key} type="button" className={kind === key ? 'on' : undefined} {...kindRadio(key)}>
                  {key === 'all' ? <>전체{ready && <span className="n">{found.length}</span>}</> : KINDS[key].label}
                </button>
              ))}
            </div>
          </div>
          <span className="sp" />
          <label className="input search">
            <SearchIcon />
            <input type="search" aria-label="프로젝트 찾기" placeholder="프로젝트 찾기" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          {canProject && (
            <div className="anchor">
              <button ref={opener} type="button" className="btn primary" disabled={!ready?.categories.length} aria-expanded={creating} onClick={() => setCreating((open) => !open)}>
                <PlusIcon />새 프로젝트<ChevronIcon />
              </button>
              {creating && ready && <NewProjectPop categories={ready.categories} draft={openDraft} onDraft={setDraft} onCreated={onChanged} onClose={closePop} />}
            </div>
          )}
        </div>
        <div className="proj-scroll">
          {catalog.status === 'loading' && <ProjectsSkeleton />}
          {catalog.status === 'error' && <LoadError onRetry={onRetry} />}
          {ready && ready.categories.length === 0 && (
            <div className="empty">
              <span className="t">{canCategory ? '대분류가 없어요' : '초대받은 프로젝트가 없어요'}</span>
              {canCategory && <NewCategory onChanged={onChanged} />}
            </div>
          )}
          {ready && ready.categories.map((category) => {
            const projects = visible.filter((p) => p.category_id === category.id);
            if (filtering && projects.length === 0) return null;
            return <Group key={category.id} category={category} projects={projects} canCategory={canCategory} canProject={canProject} mediaCount={ready.mediaCount} onChanged={onChanged} />;
          })}
          {ready && filtering && visible.length === 0 && <div className="empty"><span className="meta">맞는 프로젝트가 없어요</span></div>}
          {ready && ready.categories.length > 0 && canCategory && !filtering && <div className="pg-add"><NewCategory onChanged={onChanged} /></div>}
        </div>
      </section>
    </main>
  );
}

type GroupProps = { category: Category; projects: Project[]; canCategory: boolean; canProject: boolean; mediaCount: Map<string, number>; onChanged: () => Promise<void> };

function Group({ category, projects, canCategory, canProject, mediaCount, onChanged }: GroupProps) {
  const [editing, setEditing] = useState(false);
  const rename = useRestoringFocus(editing);
  return (
    <section className="pg" aria-label={category.name}>
      <div className="pg-head">
        {editing
          ? <InlineEdit label="대분류 이름" initial={category.name} onSave={async (name) => { await api.renameCategory(category.id, name); await onChanged(); }} onDone={() => setEditing(false)} />
          : <h2 className="pg-t ell">{category.name}</h2>}
        <span className="n">{projects.length}</span>
        {canCategory && !editing && <button ref={rename} type="button" className="ibtn" aria-label="대분류 이름 바꾸기" title="이름 바꾸기" onClick={() => setEditing(true)}><PencilIcon /></button>}
      </div>
      {projects.length > 0 && <div className="proj-grid">{projects.map((project) => <ProjectCard key={project.id} project={project} files={mediaCount.get(project.id) ?? 0} canEdit={canProject} onChanged={onChanged} />)}</div>}
    </section>
  );
}

function NewCategory({ onChanged }: { onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const button = useRestoringFocus(editing);
  if (editing) return <InlineEdit label="대분류 이름" initial="" onSave={async (name) => { await api.createCategory(name); await onChanged(); }} onDone={() => setEditing(false)} />;
  return <button ref={button} type="button" className="btn" onClick={() => setEditing(true)}><PlusIcon />대분류 만들기</button>;
}

export function ProjectsSkeleton() {
  return (
    <section className="pg" aria-busy="true" aria-label="불러오는 중">
      <div className="pg-head"><span className="skeleton line head" /></div>
      <div className="proj-grid">
        {[0, 1, 2, 3].map((n) => (
          <div key={n} className="pcard">
            <div className="poster skeleton" />
            <div className="stack g1">
              <div className="pcard-title"><span className="skeleton line" /></div>
              <span className="skeleton line short" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="load-error" role="alert">
      <WarnIcon large />
      <span className="grow">목록을 불러오지 못했어요</span>
      <button type="button" className="btn" onClick={onRetry}>다시 시도</button>
    </div>
  );
}
