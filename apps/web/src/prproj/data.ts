import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type JobView, type Media, type PrprojMap, type PrprojParse } from '../api';
import { readFailure } from '../doc/batch';
import type { Notice } from '../doc/types';
import { useProjectEvents, type ProjectEvent } from '../hooks';
import type { UploadView } from '../upload/uploader';

export type ParseJob = JobView & { created_at: string };
export type Parse = { status: 'none' } | { status: 'loading' } | { status: 'parsing'; job: ParseJob | null } | { status: 'failed' } | { status: 'ready'; parse: PrprojParse; job: ParseJob };
export type MapState = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; map: PrprojMap };
type Files = { status: 'loading' } | { status: 'error' } | { status: 'ready'; files: Media[] };

const isPrproj = (name: string) => name.toLowerCase().endsWith('.prproj');
const SETTLE_MS = 300;

export function usePrproj(projectId: string, projectIds: string[], uploads: UploadView[]) {
  const [files, setFiles] = useState<Files>({ status: 'loading' });
  const [fileId, setFileId] = useState<string | null>(null);
  const [parse, setParse] = useState<Parse>({ status: 'loading' });
  const [sequenceId, setSequenceId] = useState<string | null>(null);
  const [map, setMap] = useState<MapState>({ status: 'idle' });
  const [library, setLibrary] = useState<Media[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const scope = projectIds.join(',');

  const loadFiles = useCallback(async (pick?: string) => {
    try {
      const list = (await api.media(projectId)).filter((m) => m.kind === 'prproj' && m.status !== 'trashed');
      setFiles({ status: 'ready', files: list });
      setFileId((current) => pick ?? (current && list.some((m) => m.id === current) ? current : list[list.length - 1]?.id ?? null));
    } catch { setFiles({ status: 'error' }); }
  }, [projectId]);

  const loadLibrary = useCallback(async () => {
    const all = await api.media().catch(() => null);
    if (all) setLibrary(all.filter((m) => scope.split(',').includes(m.project_id) && m.kind !== 'prproj' && m.status !== 'uploading' && m.status !== 'trashed'));
  }, [scope]);

  const loadParse = useCallback(async (id: string) => {
    try {
      const jobs = (await api.mediaJobs(id)) as ParseJob[];
      const job = [...jobs].reverse().find((j) => j.kind === 'prproj_parse') ?? null;
      if (job?.status === 'done') setParse({ status: 'ready', parse: job.result as PrprojParse, job });
      else if (job?.status === 'failed') setParse({ status: 'failed' });
      else setParse({ status: 'parsing', job });
    } catch { setParse({ status: 'failed' }); }
  }, []);

  useEffect(() => { void loadFiles(); void loadLibrary(); }, [loadFiles, loadLibrary]);
  useEffect(() => {
    if (!fileId) { setParse(files.status === 'ready' ? { status: 'none' } : { status: 'loading' }); return; }
    setParse({ status: 'loading' });
    void loadParse(fileId);
  }, [fileId, files.status, loadParse]);

  useEffect(() => {
    const sequences = parse.status === 'ready' ? parse.parse.sequences : [];
    setSequenceId((current) => (sequences.some((s) => s.id === current) ? current : sequences[0]?.id ?? null));
  }, [parse]);

  const remap = useCallback(async () => {
    if (!fileId || !sequenceId || parse.status !== 'ready') { setMap({ status: 'idle' }); return; }
    try { setMap({ status: 'ready', map: await api.prprojMap(fileId, sequenceId) }); } catch { setMap({ status: 'error' }); }
  }, [fileId, sequenceId, parse.status]);
  useEffect(() => { setMap({ status: 'loading' }); void remap(); }, [remap]);

  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const onEvent = useCallback((event: ProjectEvent) => {
    if (event.type !== 'job' || !event.job.media_id) return;
    if (event.job.media_id === fileId) { void loadParse(fileId); void loadFiles(); return; }
    if (event.job.status === 'done') {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { void loadLibrary(); void remap(); }, SETTLE_MS);
    }
  }, [fileId, loadParse, loadFiles, loadLibrary, remap]);
  useProjectEvents([projectId], onEvent);

  const settled = useRef(new Set<string>());
  useEffect(() => {
    const fresh = uploads.filter((item) => item.projectId === projectId && item.state === 'done' && !settled.current.has(item.key));
    if (!fresh.length) return;
    for (const item of fresh) settled.current.add(item.key);
    const prproj = fresh.find((item) => isPrproj(item.name));
    if (prproj) void loadFiles(prproj.mediaId ?? undefined);
    if (fresh.some((item) => !isPrproj(item.name))) { void loadLibrary(); void remap(); }
  }, [uploads, projectId, loadFiles, loadLibrary, remap]);

  const bind = useCallback(async (refId: string, mediaId: string) => {
    if (!fileId) return false;
    try { await api.prprojBind(fileId, refId, mediaId); await remap(); return true; } catch (error) { setNotice(readFailure(error).notice); return false; }
  }, [fileId, remap]);

  const retry = useCallback(async () => {
    if (!fileId) return;
    try { await api.retryMedia(fileId); } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) { setNotice(readFailure(error).notice); return; }
      setNotice({ kind: 'rejected', text: '이미 처리 중이에요' });
    }
    setParse({ status: 'parsing', job: null });
    void loadParse(fileId); void loadFiles();
  }, [fileId, loadParse, loadFiles]);

  return { files, fileId, setFileId, parse, sequenceId, setSequenceId, map, library, notice, setNotice, remap, bind, retry, reloadFiles: loadFiles };
}
