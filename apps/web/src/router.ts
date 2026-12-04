import { useSyncExternalStore, type MouseEvent } from 'react';

export type Route =
  | { name: 'projects' } | { name: 'project'; projectId: string } | { name: 'editor'; projectId: string }
  | { name: 'library' } | { name: 'source'; mediaId: string } | { name: 'missing' }
  | { name: 'prproj'; projectId: string } | { name: 'final'; projectId: string };

export function parseRoute(pathname: string): Route {
  if (pathname === '/') return { name: 'projects' };
  if (pathname === '/library' || pathname === '/library/') return { name: 'library' };
  const editor = /^\/p\/([^/]+)\/edit\/?$/.exec(pathname);
  if (editor) return { name: 'editor', projectId: decodeURIComponent(editor[1]) };
  const prproj = /^\/p\/([^/]+)\/import\/?$/.exec(pathname);
  if (prproj) return { name: 'prproj', projectId: decodeURIComponent(prproj[1]) };
  const final = /^\/p\/([^/]+)\/final\/?$/.exec(pathname);
  if (final) return { name: 'final', projectId: decodeURIComponent(final[1]) };
  const project = /^\/p\/([^/]+)\/?$/.exec(pathname);
  if (project) return { name: 'project', projectId: decodeURIComponent(project[1]) };
  const source = /^\/m\/([^/]+)\/?$/.exec(pathname);
  return source ? { name: 'source', mediaId: decodeURIComponent(source[1]) } : { name: 'missing' };
}

export const projectPath = (projectId: string) => `/p/${encodeURIComponent(projectId)}`;
export const editorPath = (projectId: string) => `/p/${encodeURIComponent(projectId)}/edit`;
export const importPath = (projectId: string) => `/p/${encodeURIComponent(projectId)}/import`;
export const finalPath = (projectId: string, render = false) => `/p/${encodeURIComponent(projectId)}/final${render ? '?render=1' : ''}`;
export const sourcePath = (mediaId: string, sceneId?: string) => `/m/${encodeURIComponent(mediaId)}${sceneId ? `?scene=${encodeURIComponent(sceneId)}` : ''}`;
export const libraryPath = (params: Record<string, string> = {}) => {
  const search = new URLSearchParams(params).toString();
  return `/library${search ? `?${search}` : ''}`;
};

export function navigate(path: string, replace = false) {
  if (path === location.pathname + location.search) return;
  if (replace) history.replaceState(null, '', path); else history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  if (!replace) window.scrollTo(0, 0);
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

export function useSearch() {
  return new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));
}
