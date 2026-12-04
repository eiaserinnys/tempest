import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, UNAUTHORIZED_EVENT, type Me } from './api';
import { useCatalog } from './catalog';
import { parseRoute, usePathname } from './router';
import { Header, type Crumb } from './screens/header';
import { ProjectsScreen } from './screens/projects';
import { StatusScreen, type StatusKind } from './screens/status';
import { UploadScreen } from './screens/upload';
import { useUploader } from './upload/use-uploader';

type Session = { status: 'loading' } | { status: 'ready'; me: Me } | { status: 'blocked'; kind: StatusKind };

function blockedKind(error: unknown): StatusKind {
  if (!(error instanceof ApiError)) return 'offline';
  if (error.status === 401) return 'login';
  if (error.status === 403) return 'forbidden';
  if (error.status === 410) return 'expired';
  return 'offline';
}

export function App() {
  const [session, setSession] = useState<Session>({ status: 'loading' });
  const loadMe = useCallback(() => {
    setSession({ status: 'loading' });
    api.me().then((me) => setSession({ status: 'ready', me }), (error) => setSession({ status: 'blocked', kind: blockedKind(error) }));
  }, []);
  useEffect(() => {
    loadMe();
    const unauthorized = () => setSession({ status: 'blocked', kind: 'login' });
    window.addEventListener(UNAUTHORIZED_EVENT, unauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, unauthorized);
  }, [loadMe]);

  if (session.status === 'blocked') return <StatusScreen kind={session.kind} onRetry={loadMe} />;
  if (session.status === 'loading') {
    return <div className="shell"><Header me={null} crumbs={[]} /><main className="proj-page"><section className="panel proj"><div className="proj-bar"><span className="skeleton line" /></div></section></main></div>;
  }
  return <Workspace me={session.me} />;
}

function Workspace({ me }: { me: Me }) {
  const route = parseRoute(usePathname());
  const { catalog, reload, retry } = useCatalog();
  const { uploader, items } = useUploader();
  const crumbs: Crumb[] = [];
  if (route.name === 'project' && catalog.status === 'ready') {
    const project = catalog.projects.find((p) => p.id === route.projectId);
    const category = project && catalog.categories.find((c) => c.id === project.category_id);
    crumbs.push({ label: '프로젝트', href: '/' });
    if (category) crumbs.push({ label: category.name });
    if (project) crumbs.push({ label: project.title });
  }
  return (
    <div className="shell">
      <Header me={me} crumbs={crumbs} />
      {route.name === 'project'
        ? <UploadScreen key={route.projectId} projectId={route.projectId} catalog={catalog} onRetry={retry} uploader={uploader} items={items} />
        : <ProjectsScreen me={me} catalog={catalog} onRetry={retry} onChanged={reload} />}
    </div>
  );
}
