import type { Media } from '../api';

export type SourceFilter = { projects: Set<string>; uploaders: Set<string> | null; processing: boolean };
const LISTED = new Set(['uploaded', 'transcoding', 'ready', 'failed']);
export const isSource = (media: Media) => LISTED.has(media.status);
export const isProcessing = (media: Media) => media.status === 'uploaded' || media.status === 'transcoding';

export function librarySources(media: Media[], filter: SourceFilter) {
  return media.filter((m) => isSource(m) && m.kind === 'video' && filter.projects.has(m.project_id)
    && (!filter.uploaders || filter.uploaders.has(m.uploaded_by)) && (filter.processing || !isProcessing(m)));
}
