import { useSyncExternalStore, type MouseEvent } from 'react';

export type Route = { name: 'projects' } | { name: 'project'; projectId: string } | { name: 'missing' };

export function parseRoute(pathname: string): Route {
  if (pathname === '/') return { name: 'projects' };
  const project = /^\/p\/([^/]+)\/?$/.exec(pathname);
  return project ? { name: 'project', projectId: decodeURIComponent(project[1]) } : { name: 'missing' };
}

export function projectPath(projectId: string) {
  return `/p/${encodeURIComponent(projectId)}`;
}

export function navigate(path: string) {
  if (path === location.pathname) return;
  history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

export function followLink(event: MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(event.currentTarget.getAttribute('href')!);
}

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}

export function usePathname() {
  return useSyncExternalStore(subscribe, () => location.pathname);
}
