import { useCallback, useRef, useState } from 'react';
import { api, type Category, type Me, type Project, type ProjectKind } from '../api';
import type { Catalog } from '../catalog';
import { ChevronIcon, PencilIcon, PlusIcon, WarnIcon } from '../icons';
import { kindView } from '../kinds';
import { InlineEdit, useRestoringFocus } from './inline-edit';
import { KindEditor } from './kind-editor';
import { NewProjectPop, type Draft } from './new-project';
import { ProjectCard } from './project-card';
import { KindEditButton, ProjectsBar } from './projects-bar';

type Props = { me: Me; catalog: Catalog; onRetry: () => void; onChanged: () => Promise<void> };

export function ProjectsScreen({ me, catalog, onRetry, onChanged }: Props) {
  const [picked, setKind] = useState('all');
  const [editingKinds, setEditingKinds] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const canProject = me.role !== 'worker';
  const canCategory = me.role === 'director';
  const ready = catalog.status === 'ready' ? catalog : null;
  const closePop = useCallback((keep: boolean) => {
    setCreating(false);
    if (!keep) setDraft(null);
    opener.current?.focus();
  }, []);
  const needle = query.trim().toLowerCase();
  const kinds = ready?.kinds ?? [];
  const kind = kinds.some((item) => item.id === picked) ? picked : 'all';
  const found = (ready?.projects ?? []).filter((p) => !needle || p.title.toLowerCase().includes(needle));
  const visible = found.filter((p) => kind === 'all' || p.kind === kind);
  const filtering = kind !== 'all' || Boolean(needle);
  const categories = ready?.categories ?? [];
  const kept = draft && categories.some((c) => c.id === draft.categoryId) ? draft : { title: '', categoryId: categories[0]?.id ?? '', kind: '' };
  const openDraft = kinds.some((item) => item.id === kept.kind) ? kept : { ...kept, kind: kinds[0]?.id ?? '' };

  return (
    <main className="proj-page">
      <section className="panel proj">
        <ProjectsBar kinds={ready?.kinds ?? null} kind={kind} onKind={setKind} count={ready ? found.length : null} query={query} onQuery={setQuery} failed={catalog.status === 'error'}
          edit={canProject && <KindEditButton disabled={!ready} onClick={() => setEditingKinds(true)} />}>
          {canProject && (
            <div className="anchor">
              <button ref={opener} type="button" className="btn primary" disabled={!ready?.categories.length} aria-expanded={creating} onClick={() => setCreating((open) => !open)}>
                <PlusIcon />새 프로젝트<ChevronIcon />
              </button>
              {creating && ready && <NewProjectPop categories={ready.categories} projects={ready.projects} kinds={ready.kinds} draft={openDraft} onDraft={setDraft} onCreated={onChanged} onClose={closePop} />}
            </div>
          )}
        </ProjectsBar>
        <div className="proj-scroll">
          {catalog.status === 'loading' && <ProjectsSkeleton />}
          {catalog.status === 'error' && <LoadError message="프로젝트 목록을 불러오지 못했어요" onRetry={onRetry} />}
          {ready && ready.categories.length === 0 && (
            <div className="empty">
              <span className="t">{canCategory ? '대분류가 없어요' : '초대받은 프로젝트가 없어요'}</span>
              {canCategory && <NewCategory onChanged={onChanged} />}
            </div>
          )}
          {ready && ready.categories.map((category) => {
            const projects = visible.filter((p) => p.category_id === category.id);
            if (filtering && projects.length === 0) return null;
            return <Group key={category.id} category={category} projects={projects} kinds={ready.kinds} canCategory={canCategory} canProject={canProject} mediaCount={ready.mediaCount} onChanged={onChanged} />;
          })}
          {ready && filtering && visible.length === 0 && <div className="empty"><span className="meta">맞는 프로젝트가 없어요</span></div>}
          {ready && ready.categories.length > 0 && canCategory && !filtering && <div className="pg-add"><NewCategory onChanged={onChanged} /></div>}
        </div>
        {editingKinds && ready && <KindEditor kinds={ready.kinds} onSaved={onChanged} onClose={() => setEditingKinds(false)} />}
      </section>
    </main>
  );
}

type GroupProps = { category: Category; projects: Project[]; kinds: ProjectKind[]; canCategory: boolean; canProject: boolean; mediaCount: Map<string, number>; onChanged: () => Promise<void> };

function Group({ category, projects, kinds, canCategory, canProject, mediaCount, onChanged }: GroupProps) {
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
      {projects.length > 0 && <div className="proj-grid">{projects.map((project) => <ProjectCard key={project.id} project={project} kind={kindView(kinds, project.kind)} files={mediaCount.get(project.id) ?? 0} canEdit={canProject} onChanged={onChanged} />)}</div>}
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

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="load-error" role="alert">
      <WarnIcon large />
      <span className="grow">{message}</span>
      <button type="button" className="btn" onClick={onRetry}>다시 시도</button>
    </div>
  );
}
