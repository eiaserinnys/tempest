import type { Batch, BatchResult, DocView, HistoryBatch, MediaDetail, Scene, SceneQuery, UndoResult } from './doc/types';

export type Role = 'director' | 'agent' | 'worker';
export type Me = { role: Role; email?: string; actor?: string };
export type Category = { id: string; name: string };
export type ProjectKind = 'trailer' | 'promo_fhd' | 'eb_shorts' | 'ssy_shorts';
export type Project = { id: string; category_id: string; kind: ProjectKind; title: string; status: 'open' | 'closed'; hold?: number };
export type MediaStatus = 'uploading' | 'uploaded' | 'transcoding' | 'ready' | 'failed' | 'trashed';
export type Media = { id: string; project_id: string; name: string; kind: string; size: number; status: MediaStatus; uploaded_by: string; sha256: string | null; probe: string | null; proxy: string | null; thumbs: string | null; music: string | null };
export type PartUrl = { part_number: number; url: string };
export type UploadSession = { upload_id: string; part_size: number; part_urls: PartUrl[] };
export type StartedUpload = UploadSession & { media_id: string };
export type PartEtag = { part_number: number; etag: string };
export type JobView = { id: string; kind: string; status: 'queued' | 'running' | 'done' | 'failed'; progress: number; media_id: string | null; project_id: string | null; error: string | null; result: unknown };

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly body: Record<string, unknown> = {}) { super(message); }
}

export const UNAUTHORIZED_EVENT = 'tempest:unauthorized';

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  if (!response.ok) {
    const detail = await response.json().catch(() => ({})) as Record<string, unknown>;
    throw new ApiError(response.status, typeof detail.error === 'string' ? detail.error : response.statusText, detail);
  }
  return response.json() as Promise<T>;
}

const id = encodeURIComponent;
function query(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const api = {
  me: () => request<Me>('GET', '/api/me'),
  categories: () => request<Category[]>('GET', '/api/categories'),
  createCategory: (name: string) => request<Category>('POST', '/api/categories', { name }),
  renameCategory: (categoryId: string, name: string) => request<Category>('PATCH', `/api/categories/${id(categoryId)}`, { name }),
  projects: () => request<Project[]>('GET', '/api/projects'),
  createProject: (body: { category_id: string; kind: ProjectKind; title: string }) => request<Project>('POST', '/api/projects', body),
  renameProject: (projectId: string, title: string) => request<Project>('PATCH', `/api/projects/${id(projectId)}`, { title }),
  media: (projectId?: string) => request<Media[]>('GET', `/api/media${query({ project_id: projectId })}`),
  mediaDetail: (mediaId: string) => request<MediaDetail>('GET', `/api/media/${id(mediaId)}`),
  mediaJobs: (mediaId: string) => request<JobView[]>('GET', `/api/media/${id(mediaId)}/jobs`),
  uploadInit: (body: { project_id: string; name: string; size: number }) => request<StartedUpload>('POST', '/api/media/upload_init', body),
  uploadResume: (uploadId: string) => request<UploadSession>('POST', '/api/media/upload_resume', { upload_id: uploadId }),
  uploadComplete: (body: { upload_id: string; etags: PartEtag[]; sha256: string }) => request<Media>('POST', '/api/media/upload_complete', body),
  mediaScenes: (mediaId: string) => request<Scene[]>('GET', `/api/media/${id(mediaId)}/scenes`),
  searchScenes: (q: SceneQuery) => request<Scene[]>('GET', `/api/scenes${query({ category: q.category, project: q.project, source: q.source, tags: q.tags?.join(','), text: q.text?.trim(), min_len: q.minLen, max_len: q.maxLen })}`),
  sceneDetect: (mediaId: string, force: boolean) => request<{ job: JobView }>('POST', `/api/media/${id(mediaId)}/scene_detect`, { force }),
  analyzeMusic: (mediaId: string) => request<{ result?: unknown; job?: JobView }>('POST', `/api/media/${id(mediaId)}/analyze_music`, {}),
  doc: (projectId: string) => request<DocView>('GET', `/api/projects/${id(projectId)}/doc`),
  batch: (projectId: string, body: Batch) => request<BatchResult>('POST', `/api/projects/${id(projectId)}/batch`, body),
  history: (projectId: string) => request<{ batches: HistoryBatch[] }>('GET', `/api/projects/${id(projectId)}/history?limit=200`),
  undo: (projectId: string, body: { batch_id?: string; confirm?: boolean }) => request<UndoResult>('POST', `/api/projects/${id(projectId)}/history/undo`, body),
  redo: (projectId: string) => request<UndoResult>('POST', `/api/projects/${id(projectId)}/history/redo`, {}),
  setHold: (projectId: string, hold: boolean) => request<{ hold: boolean }>('POST', `/api/projects/${id(projectId)}/hold`, { hold }),
};
