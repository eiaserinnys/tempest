import type { Media } from '../api';
import { probeOf, sec, subT } from '../doc/time';
import type { Scene } from '../doc/types';

export type SourceFilter = { projects: Set<string>; uploaders: Set<string> | null; processing: boolean };
const LISTED = new Set(['uploaded', 'transcoding', 'ready', 'failed']);
export const isSource = (media: Media) => LISTED.has(media.status);
export const isProcessing = (media: Media) => media.status === 'uploaded' || media.status === 'transcoding';

export function librarySources(media: Media[], filter: SourceFilter) {
  return media.filter((m) => isSource(m) && m.kind === 'video' && filter.projects.has(m.project_id)
    && (!filter.uploaders || filter.uploaders.has(m.uploaded_by)) && (filter.processing || !isProcessing(m)));
}

export type UploadedWithin = 'all' | 'today' | 'week' | 'month';
export const UPLOADED_WITHIN: Record<UploadedWithin, string> = { all: '전체', today: '오늘', week: '7일', month: '30일' };
const DAY_MS = 24 * 60 * 60 * 1000;

export function uploadedWithin(media: Media, within: UploadedWithin, now: number) {
  if (within === 'all') return true;
  if (media.created_at === null) return false;
  const since = within === 'today' ? new Date(now).setHours(0, 0, 0, 0) : now - (within === 'week' ? 7 : 30) * DAY_MS;
  return media.created_at >= since;
}

export type LibrarySort = 'latest' | 'name' | 'duration';
export type SortDir = 'asc' | 'desc';
export type LibraryOrder = { sort: LibrarySort; dir: SortDir };
export const LIBRARY_SORTS: Record<LibrarySort, string> = { latest: '최신순', name: '이름순', duration: '길이순' };
export const DEFAULT_SORT_DIR: Record<LibrarySort, SortDir> = { latest: 'desc', name: 'asc', duration: 'desc' };

const byText = (a: string, b: string) => a.localeCompare(b, 'ko', { numeric: true });
const directed = (ascending: number, dir: SortDir) => (dir === 'asc' ? ascending : -ascending);

function byNumber(a: number | null, b: number | null, dir: SortDir) {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return directed(a - b, dir);
}

export function sortSources(media: Media[], sort: LibrarySort, dir: SortDir) {
  const length = (m: Media) => probeOf(m.probe)?.duration ?? null;
  const compare: Record<LibrarySort, (a: Media, b: Media) => number> = {
    latest: (a, b) => byNumber(a.created_at, b.created_at, dir),
    name: (a, b) => directed(byText(a.name, b.name), dir),
    duration: (a, b) => byNumber(length(a), length(b), dir) || byText(a.name, b.name),
  };
  return [...media].sort(compare[sort]);
}

export function sortScenes<T extends Scene>(scenes: T[], mediaById: ReadonlyMap<string, Media>, sort: LibrarySort, dir: SortDir) {
  const created = (s: Scene) => mediaById.get(s.media)?.created_at ?? null;
  const file = (s: Scene) => mediaById.get(s.media)?.name ?? '';
  const title = (s: Scene) => s.label?.trim() || file(s);
  const length = (s: Scene) => sec(subT(s.out_t, s.in_t));
  const byFile = (a: Scene, b: Scene) => byText(file(a), file(b));
  const byStart = (a: Scene, b: Scene) => sec(a.in_t) - sec(b.in_t);
  const compare: Record<LibrarySort, (a: Scene, b: Scene) => number> = {
    latest: (a, b) => byNumber(created(a), created(b), dir) || byFile(a, b) || byStart(a, b),
    name: (a, b) => directed(byText(title(a), title(b)), dir) || byFile(a, b) || byStart(a, b),
    duration: (a, b) => byNumber(length(a), length(b), dir) || byStart(a, b),
  };
  return [...scenes].sort(compare[sort]);
}
