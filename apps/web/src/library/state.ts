import type { CategoryLibrary, LibraryItem, Media } from '../api';
import type { MediaDetail, MediaViews, Scene } from '../doc/types';
import type { LengthBand } from './data';
import { DEFAULT_SORT_DIR, type LibraryOrder, type UploadedWithin } from './model';

export type LibraryView = 'sources' | 'scenes';
export type LibraryViewState = {
  view: LibraryView; to: string | null;
  unchecked: ReadonlySet<string>; hidden: ReadonlySet<string>; length: LengthBand; tags: string[]; text: string; processing: boolean;
  within: UploadedWithin; order: LibraryOrder; unpickedOnly: boolean; selectedId: string | null;
  scrollTop: number; sideScrollTop: number; windowScrollY: number;
};

export const categoryLibraryCache = new Map<string, CategoryLibrary>();
export const thumbStripCache = new Map<string, MediaViews['thumbs']>();
export const mediaDetailCache = new Map<string, MediaDetail>();
export type EditorLists = { media: Media[]; library: LibraryItem[] | null; scenes: Scene[] | null; detecting: ReadonlySet<string> };
export const editorListsCache = new Map<string, EditorLists>();
export const projectLibraryCache = new Map<string, Map<string, boolean>>();
export const viewStateByCategory = new Map<string, LibraryViewState>();

const initialViewState = (): LibraryViewState => ({
  view: 'sources', to: null, unchecked: new Set(), hidden: new Set(), length: 'all', tags: [], text: '', processing: true,
  within: 'all', order: { sort: 'latest', dir: DEFAULT_SORT_DIR.latest }, unpickedOnly: false, selectedId: null,
  scrollTop: 0, sideScrollTop: 0, windowScrollY: 0,
});

export const readViewState = (categoryId: string | null) => (categoryId ? viewStateByCategory.get(categoryId) : undefined) ?? initialViewState();

export function saveViewState(categoryId: string, patch: Partial<LibraryViewState>) {
  viewStateByCategory.set(categoryId, { ...readViewState(categoryId), ...patch });
}

export function resolveLibraryRouteState(search: URLSearchParams, saved: Pick<LibraryViewState, 'view' | 'to'> | undefined) {
  const view = search.get('view');
  return {
    view: view === 'scenes' || view === 'sources' ? view : saved?.view ?? 'sources',
    to: search.get('to') ?? saved?.to ?? null,
  };
}
