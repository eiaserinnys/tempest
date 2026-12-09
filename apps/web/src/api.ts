import type { PeaksResponse, RenderSettings, Selection } from '@tempest/contracts';
import type { Batch, BatchResult, DocView, HistoryBatch, MediaDetail, MediaViews, Rational, Scene, SceneQuery, UndoResult } from './doc/types';

export type Role = 'director' | 'agent' | 'worker';
export type Me = { role: Role; email?: string; actor?: string };
export type Category = { id: string; name: string };
export type KindSequence = { w: number; h: number; fps: Rational; out_fps: Rational };
export type ProjectKindDraft = { id?: string; name: string; sequence: KindSequence };
export type ProjectKind = Required<ProjectKindDraft> & { projects: number };
export type Project = { id: string; category_id: string; kind: string; title: string; status: 'open' | 'closed'; sequence: KindSequence; hold?: number; poster_url?: string | null };
export type UsedMedia = { id: string; name: string; download_name: string; size: number; kind: string; url: string };
export type PremiereMode = 'full' | 'trimmed' | 'xml';
export type PremiereExportSummary = { sources: number; size: number; trimmed_size: number; slates: number; empty: boolean; blocked: { id: string; reason: 'missing' | 'forbidden' | 'not_ready' | 'not_probed' }[] };
export type MediaStatus = 'uploading' | 'uploaded' | 'transcoding' | 'ready' | 'failed' | 'trashed';
export type Invite = { id: string; name: string; project_ids: string[]; expires_at: number; url: string; ended: boolean };
export type PersonName = { by: string; name: string };
export type Media = { id: string; project_id: string; name: string; kind: string; size: number; status: MediaStatus; uploaded_by: string; sha256: string | null; probe: string | null; proxy: string | null; thumbs: string | null; music: string | null; created_at: number | null };
export type LibraryItem = Media & { added_by: string; added_at: number; used: boolean; poster_url: string | null };
export type PartUrl = { part_number: number; url: string };
export type UploadSession = { upload_id: string; part_size: number; part_urls: PartUrl[] };
export type StartedUpload = UploadSession & { media_id: string };
export type PartEtag = { part_number: number; etag: string };
export type RenderSummary = { duration: number; frames: number; w: number; h: number; lufs: number; peak_dbtp: number; size: number };
export type RenderSettingsView = { w: number; h: number; fps: { num: number; den: number }; max_bitrate_kbps: number | null };
export type RenderView = { settings: RenderSettingsView; job_id: string; output: string; version: number; key: string; status: 'queued' | 'running' | 'done' | 'failed'; progress: number; error: string | null; created_at: string; result: RenderSummary | null };
export type RenderResult = Omit<RenderView, 'result'> & { result: RenderSummary & { fps_num: number; fps_den: number; elapsed_sec: number }; url: string; expires_at: string };
export type DetectMode = 'adaptive' | 'lull' | 'single';
export type JobView = { id: string; kind: string; status: 'queued' | 'running' | 'done' | 'failed'; progress: number; media_id: string | null; project_id: string | null; error: string | null; result: unknown };

export type Use = { projectId: string; title: string; from: number; to: number };
export type CategoryLibrary = {
  media: Media[]; scenes: (Scene & { thumb_url: string | null; clip_url: string | null })[];
  uses: Record<string, Use[]>; jobs: Record<string, Pick<JobView, 'kind' | 'progress' | 'status'>>; detecting: string[];
};

export type EditRate = 50 | 59.94 | 60;
export type EditRateResult = { version: number; unit_version: number; changed: boolean };

export type PrprojClip = { ref_id: string | null; ref_kind: 'file' | 'generated' | 'sequence'; name: string; start_ticks: number; end_ticks: number; in_ticks: number; out_ticks: number; speed: number; disabled: boolean };
export type PrprojTrack = { kind: 'video' | 'audio'; index: number; muted: boolean; clips: PrprojClip[] };
export type PrprojSequence = { id: string; name: string; w: number; h: number; frame_ticks: number; length_ticks: number; tracks: PrprojTrack[] };
export type PrprojParse = { ticks_per_second: number; sequences: PrprojSequence[]; refs: { ref_id: string; ref_kind: 'file' | 'generated'; name: string; path: string | null }[] };
export type PrprojCandidate = { media_id: string; name: string; project_id: string; duration: number | null };
export type PrprojMap = {
  sequence: { id: string; name: string }; matched: { ref_id: string; name: string; media_id: string; how: string }[];
  unmatched: { ref_id: string; name: string; path: string | null; candidates: PrprojCandidate[] }[]; generated: { ref_id: string; name: string; clips: number }[];
};
export type PrprojImport = { version: number; batch_id: string; imported: { cuts: number; audio_clips: number }; trimmed: number };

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
  categoryLibrary: (categoryId: string) => request<CategoryLibrary>('GET', `/api/categories/${id(categoryId)}/library`),
  createCategory: (name: string) => request<Category>('POST', '/api/categories', { name }),
  renameCategory: (categoryId: string, name: string) => request<Category>('PATCH', `/api/categories/${id(categoryId)}`, { name }),
  projectKinds: () => request<ProjectKind[]>('GET', '/api/project-kinds'),
  saveProjectKinds: (kinds: ProjectKindDraft[]) => request<ProjectKind[]>('PUT', '/api/project-kinds', { kinds }),
  projects: () => request<Project[]>('GET', '/api/projects'),
  createProject: (body: { category_id: string; kind: string; title: string }) => request<Project>('POST', '/api/projects', body),
  renameProject: (projectId: string, title: string) => request<Project>('PATCH', `/api/projects/${id(projectId)}`, { title }),
  invites: () => request<Invite[]>('GET', '/api/invites'),
  createInvite: (body: { name: string; project_ids: string[]; expires_days: number }) => request<Omit<Invite, 'ended'>>('POST', '/api/invites', body),
  revokeInvite: (inviteId: string) => request<Invite>('DELETE', `/api/invites/${id(inviteId)}`),
  people: () => request<PersonName[]>('GET', '/api/people'),
  usedMedia: (projectId: string) => request<UsedMedia[]>('GET', `/api/projects/${id(projectId)}/used_media`),
  premiereExport: (projectId: string) => request<PremiereExportSummary>('GET', `/api/projects/${id(projectId)}/premiere_export`),
  premiereExportUrl: (projectId: string, mode: PremiereMode) => `/api/projects/${id(projectId)}/premiere_export.zip?mode=${mode}`,
  library: (projectId: string) => request<LibraryItem[]>('GET', `/api/projects/${id(projectId)}/library`),
  libraryAdd: (projectId: string, mediaIds: string[]) => request<{ added: number }>('POST', `/api/projects/${id(projectId)}/library`, { media_ids: mediaIds }),
  libraryRemove: (projectId: string, mediaId: string) => request<{ removed: true }>('DELETE', `/api/projects/${id(projectId)}/library/${id(mediaId)}`),
  media: (projectId?: string) => request<Media[]>('GET', `/api/media${query({ project_id: projectId })}`),
  mediaDetail: (mediaId: string) => request<MediaDetail>('GET', `/api/media/${id(mediaId)}`),
  mediaThumbs: (mediaId: string) => request<{ thumbs: MediaViews['thumbs'] }>('GET', `/api/media/${id(mediaId)}/thumbs`),
  mediaDetails: (mediaIds: string[]) => request<{ media: MediaDetail[]; detecting: string[] }>('POST', '/api/media/details', { media_ids: mediaIds }),
  mediaStrips: (mediaIds: string[]) => request<{ thumbs: Record<string, MediaViews['thumbs']> }>('POST', '/api/media/thumbs', { media_ids: mediaIds }),
  peaks: (mediaId: string) => request<PeaksResponse>('GET', `/api/media/${id(mediaId)}/peaks`),
  mediaJobs: (mediaId: string) => request<JobView[]>('GET', `/api/media/${id(mediaId)}/jobs`),
  deleteMedia: (mediaId: string) => request<{ id: string; trashed: true }>('DELETE', `/api/media/${id(mediaId)}`),
  restoreMedia: (mediaId: string) => request<{ id: string; trashed: false }>('POST', `/api/media/${id(mediaId)}/restore`, {}),
  moveMedia: (mediaId: string, projectId: string) => request<Media>('POST', `/api/media/${id(mediaId)}/move`, { project_id: projectId }),
  uploadInit: (body: { project_id: string; name: string; size: number }) => request<StartedUpload>('POST', '/api/media/upload_init', body),
  uploadResume: (uploadId: string) => request<UploadSession>('POST', '/api/media/upload_resume', { upload_id: uploadId }),
  uploadComplete: (body: { upload_id: string; etags: PartEtag[]; sha256: string }) => request<Media>('POST', '/api/media/upload_complete', body),
  mediaScenes: (mediaId: string) => request<Scene[]>('GET', `/api/media/${id(mediaId)}/scenes`),
  searchScenes: (q: SceneQuery) => request<Scene[]>('GET', `/api/scenes${query({ category: q.category, project: q.project, library: q.library, limit: q.limit, source: q.source, tags: q.tags?.join(','), text: q.text?.trim(), min_len: q.minLen, max_len: q.maxLen })}`),
  likeScene: (sceneId: string, liked: boolean) => request<Scene>('PUT', `/api/scenes/${id(sceneId)}/like`, { liked }),
  sceneDetect: (mediaId: string, body: { force: boolean; mode: DetectMode }) => request<{ mode?: DetectMode; job?: JobView; batch_id?: string; scenes?: Scene[] }>('POST', `/api/media/${id(mediaId)}/scene_detect`, body),
  analyzeMusic: (mediaId: string) => request<{ result?: unknown; job?: JobView }>('POST', `/api/media/${id(mediaId)}/analyze_music`, {}),
  doc: (projectId: string) => request<DocView>('GET', `/api/projects/${id(projectId)}/doc`),
  batch: (projectId: string, body: Batch) => request<BatchResult>('POST', `/api/projects/${id(projectId)}/batch`, body),
  setEditRate: (projectId: string, body: { fps: EditRate; base_version: number }) => request<EditRateResult>('POST', `/api/projects/${id(projectId)}/edit_rate`, body),
  history: (projectId: string) => request<{ batches: HistoryBatch[] }>('GET', `/api/projects/${id(projectId)}/history?limit=200`),
  undo: (projectId: string, body: { batch_id?: string; confirm?: boolean }) => request<UndoResult>('POST', `/api/projects/${id(projectId)}/history/undo`, body),
  redo: (projectId: string) => request<UndoResult>('POST', `/api/projects/${id(projectId)}/history/redo`, {}),
  setHold: (projectId: string, hold: boolean) => request<{ hold: boolean }>('POST', `/api/projects/${id(projectId)}/hold`, { hold }),
  retryMedia: (mediaId: string) => request<{ media_id: string; status: MediaStatus }>('POST', `/api/media/${id(mediaId)}/retry`, {}),
  prprojMap: (prprojId: string, sequence: string) => request<PrprojMap>('POST', `/api/media/${id(prprojId)}/prproj/map`, { sequence }),
  prprojBind: (prprojId: string, refId: string, mediaId: string) => request<{ ref_id: string; media_id: string }>('POST', `/api/media/${id(prprojId)}/prproj/bind`, { ref_id: refId, media_id: mediaId }),
  importPrproj: (projectId: string, body: { media_id: string; sequence: string; exclude_tracks: string[]; base_version: number }) => request<PrprojImport>('POST', `/api/projects/${id(projectId)}/import_prproj`, body),
  renders: (projectId: string) => request<{ renders: RenderView[] }>('GET', `/api/projects/${id(projectId)}/renders`),
  renderResult: (jobId: string) => request<RenderResult>('GET', `/api/renders/${id(jobId)}`),
  startRender: (projectId: string, outputs: string[], settings: RenderSettings) => request<{ jobs: { id: string; output: string; version: number }[] }>('POST', `/api/projects/${id(projectId)}/render`, { outputs, settings }),
  setSelection: (projectId: string, selection: Selection | null) => request<{ selection: Selection | null; updated_at: string | null }>('PUT', `/api/projects/${id(projectId)}/selection`, { selection }),
  importSrt: (projectId: string, body: { lang: string; srt: string; slot?: string; base_version: number }) => request<BatchResult & { cues: number }>('POST', `/api/projects/${id(projectId)}/texts/import_srt`, body),
};

export const srtPath = (projectId: string, lang: string) => `/api/projects/${id(projectId)}/texts/${id(lang)}/srt`;
