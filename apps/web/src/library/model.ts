import type { Media } from '../api';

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

export type SourceSort = 'latest' | 'name';
export const SOURCE_SORTS: Record<SourceSort, string> = { latest: '최신순', name: '이름순' };

export function sortSources(media: Media[], sort: SourceSort) {
  return [...media].sort(sort === 'name'
    ? (a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })
    : (a, b) => (b.created_at ?? -Infinity) - (a.created_at ?? -Infinity) || 0);
}
