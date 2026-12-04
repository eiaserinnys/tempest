export type Role = 'director' | 'agent' | 'worker';
export type Me = { role: Role; email?: string; actor?: string };
export type Category = { id: string; name: string };
export type ProjectKind = 'trailer' | 'promo_fhd' | 'eb_shorts' | 'ssy_shorts';
export type Project = { id: string; category_id: string; kind: ProjectKind; title: string; status: 'open' | 'closed' };
export type Media = { id: string; project_id: string; name: string; size: number; status: 'uploading' | 'uploaded'; uploaded_by: string; sha256: string | null };
export type PartUrl = { part_number: number; url: string };
export type UploadSession = { upload_id: string; part_size: number; part_urls: PartUrl[] };
export type StartedUpload = UploadSession & { media_id: string };
export type PartEtag = { part_number: number; etag: string };

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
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
    const detail = await response.json().catch(() => ({})) as { error?: string };
    throw new ApiError(response.status, detail.error ?? response.statusText);
  }
  return response.json() as Promise<T>;
}

export const api = {
  me: () => request<Me>('GET', '/api/me'),
  categories: () => request<Category[]>('GET', '/api/categories'),
  createCategory: (name: string) => request<Category>('POST', '/api/categories', { name }),
  renameCategory: (id: string, name: string) => request<Category>('PATCH', `/api/categories/${encodeURIComponent(id)}`, { name }),
  projects: () => request<Project[]>('GET', '/api/projects'),
  createProject: (body: { category_id: string; kind: ProjectKind; title: string }) => request<Project>('POST', '/api/projects', body),
  renameProject: (id: string, title: string) => request<Project>('PATCH', `/api/projects/${encodeURIComponent(id)}`, { title }),
  media: (projectId?: string) => request<Media[]>('GET', projectId ? `/api/media?project_id=${encodeURIComponent(projectId)}` : '/api/media'),
  uploadInit: (body: { project_id: string; name: string; size: number }) => request<StartedUpload>('POST', '/api/media/upload_init', body),
  uploadResume: (uploadId: string) => request<UploadSession>('POST', '/api/media/upload_resume', { upload_id: uploadId }),
  uploadComplete: (body: { upload_id: string; etags: PartEtag[]; sha256: string }) => request<Media>('POST', '/api/media/upload_complete', body),
};
