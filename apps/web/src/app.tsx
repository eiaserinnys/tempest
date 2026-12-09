import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, UNAUTHORIZED_EVENT, type Me } from './api';
import { useCatalog } from './catalog';
import { kindView } from './kinds';
import { ChevronIcon, PlusIcon } from './icons';
import { refreshPeople } from './people';
import { LibraryScreen, LibrarySkeleton } from './library/library';
import { PrprojScreen, PrprojSkeleton } from './prproj/screen';
import { parseRoute, usePathname } from './router';
import { Header, type Crumb } from './screens/header';
import { ProjectTabs, RenderLink, type ProjectTab } from './screens/project-tabs';
import { PremiereExport } from './screens/premiere-export';
import { ProjectsScreen, ProjectsSkeleton } from './screens/projects';
import { ProjectSettingsButton } from './screens/project-settings';
import { KindEditButton, ProjectsBar } from './screens/projects-bar';
import { StatusScreen } from './screens/status';
import { UploadScreen, UploadSkeleton } from './screens/upload';
import { blockedKind, resolveSession, type Session } from './session';
import { SourceScreen, SourceSkeleton } from './source/source';
import { EditorScreen, EditorSkeleton } from './timeline/editor';
import { FinalScreen, FinalSkeleton } from './final/final';
import { ShortsScreen } from './shorts/screen';
import { useUploader } from './upload/use-uploader';

export function App() {
  const [session, setSession] = useState<Session>({ status: 'loading' });
  const route = parseRoute(usePathname());
  const loadMe = useCallback(() => {
    setSession({ status: 'loading' });
    void resolveSession(location.pathname, api.me, localStorage).then((next) => {
      if (next.status === 'ready') void refreshPeople(api.people);
      setSession(next);
    });
  }, []);
  useEffect(() => {
    loadMe();
    const unauthorized = () => setSession({ status: 'blocked', kind: blockedKind(new ApiError(401, 'Unauthorized'), localStorage) });
    window.addEventListener(UNAUTHORIZED_EVENT, unauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, unauthorized);
  }, [loadMe]);

  if (session.status === 'blocked') return <StatusScreen kind={session.kind} onRetry={loadMe} />;
  if (session.status === 'loading') {
    return (
      <div className={route.name === 'library' || route.name === 'source' || route.name === 'editor' || route.name === 'final' ? 'shell fill' : 'shell'}>
        <Header me={null} crumbs={[]} />
        {route.name === 'project' && <UploadSkeleton />}
        {route.name === 'editor' && <EditorSkeleton />}
        {route.name === 'prproj' && <PrprojSkeleton />}
        {route.name === 'library' && <LibrarySkeleton />}
        {route.name === 'source' && <SourceSkeleton />}
        {route.name === 'final' && <FinalSkeleton />}
        {(route.name === 'projects' || route.name === 'missing') && <main className="proj-page"><section className="panel proj"><SessionProjectsBar /><div className="proj-scroll"><ProjectsSkeleton /></div></section></main>}
      </div>
    );
  }
  return <Workspace me={session.me} />;
}

function SessionProjectsBar() {
  const idle = () => undefined;
  return (
    <ProjectsBar kinds={null} kind="all" onKind={idle} count={null} query="" onQuery={idle} disabled edit={<KindEditButton disabled />}>
      <button type="button" className="btn primary" disabled><PlusIcon />새 프로젝트<ChevronIcon /></button>
    </ProjectsBar>
  );
}

function Workspace({ me }: { me: Me }) {
  const pathname = usePathname();
  const route = parseRoute(pathname);
  const arrived = useRef(pathname);
  useEffect(() => {
    if (arrived.current === pathname) return;
    arrived.current = pathname;
    void refreshPeople(api.people);
  }, [pathname]);
  const { catalog, reload, retry } = useCatalog();
  const { uploader, items } = useUploader();
  const [revision, setRevision] = useState(0);
  const crumbs: Crumb[] = [];
  const projectId = route.name === 'project' || route.name === 'editor' || route.name === 'prproj' || route.name === 'final' ? route.projectId : null;
  if (projectId && catalog.status === 'ready') {
    const project = catalog.projects.find((p) => p.id === projectId);
    const category = project && catalog.categories.find((c) => c.id === project.category_id);
    if (category) crumbs.push({ label: category.name });
    if (project) crumbs.push({ label: project.title });
  }
  const fill = route.name === 'library' || route.name === 'source' || route.name === 'editor' || route.name === 'final';
  const shorts = route.name === 'editor' && catalog.status === 'ready' && kindView(catalog.kinds, catalog.projects.find((p) => p.id === route.projectId)?.kind).vertical;
  const canEdit = me.role !== 'worker';
  const tab: ProjectTab | null = route.name === 'editor' ? 'edit' : route.name === 'prproj' ? 'import' : route.name === 'final' ? 'final' : null;
  const screenTabs = tab && projectId ? (
    <>
      <ProjectTabs projectId={projectId} here={tab} canImport={canEdit} />
      {me.role === 'director' && <ProjectSettingsButton key={projectId} projectId={projectId} onChanged={() => setRevision((n) => n + 1)} />}
    </>
  ) : undefined;
  const headerActions = tab && projectId && canEdit ? <><PremiereExport key={projectId} projectId={projectId} /><RenderLink projectId={projectId} /></> : undefined;
  return (
    <div className={fill ? 'shell fill' : 'shell'}>
      <Header me={me} crumbs={crumbs} tabs={screenTabs} action={headerActions} />
      {route.name === 'project' && <UploadScreen key={route.projectId} me={me} projectId={route.projectId} catalog={catalog} onRetry={retry} uploader={uploader} items={items} />}
      {route.name === 'editor' && shorts && <ShortsScreen key={`${route.projectId}.${revision}`} me={me} projectId={route.projectId} catalog={catalog} />}
      {route.name === 'final' && <FinalScreen key={`${route.projectId}.${revision}`} projectId={route.projectId} catalog={catalog} onRetry={retry} />}
      {route.name === 'editor' && !shorts && <EditorScreen key={`${route.projectId}.${revision}`} me={me} projectId={route.projectId} catalog={catalog} onRetry={retry} />}
      {route.name === 'prproj' && <PrprojScreen key={`${route.projectId}.${revision}`} me={me} projectId={route.projectId} catalog={catalog} onRetry={retry} uploader={uploader} items={items} />}
      {route.name === 'library' && <LibraryScreen me={me} catalog={catalog} onRetry={retry} />}
      {route.name === 'source' && <SourceScreen key={route.mediaId} me={me} mediaId={route.mediaId} catalog={catalog} />}
      {(route.name === 'projects' || route.name === 'missing') && <ProjectsScreen me={me} catalog={catalog} onRetry={retry} onChanged={reload} />}
    </div>
  );
}
