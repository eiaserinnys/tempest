import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { api, ApiError, type Me, type Media } from '../api';
import type { Catalog } from '../catalog';
import { formatBytes, formatLeft, formatRate } from '../format';
import { FolderIcon, InfoIcon, UploadIcon, WarnIcon } from '../icons';
import { followLink, projectPath } from '../router';
import type { Uploader, UploadView } from '../upload/uploader';
import { useJobProgress } from '../library/jobs';
import { isSource } from '../library/model';
import { LoadError } from './projects';
import { MediaRow, UploadRow } from './upload-row';

type Props = { projectId: string; catalog: Catalog; onRetry: () => void; uploader: Uploader; items: UploadView[]; me: Me };
const MAX_DEST = 4;
type MediaState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; media: Media[] };

export function UploadRowSkeleton() {
  return <div className="up-row" aria-busy="true"><span className="fico" /><div className="stack g1 up-name"><span className="skeleton line" /><span className="skeleton line short" /></div></div>;
}

function DropZone({ onPick, onFiles }: { onPick?: () => void; onFiles?: (files: FileList) => void }) {
  const [dragging, setDragging] = useState(false);
  const over = (event: DragEvent) => { if (!onFiles) return; event.preventDefault(); setDragging(true); };
  const drop = (event: DragEvent) => { if (!onFiles) return; event.preventDefault(); setDragging(false); onFiles(event.dataTransfer.files); };
  return (
    <div className={dragging ? 'up-drop drag' : 'up-drop'} onDragOver={over} onDragLeave={() => setDragging(false)} onDrop={drop}>
      <div className="big-ico"><UploadIcon /></div>
      <div className="grow stack g1">
        <span className="t">파일을 여기에 끌어 놓으세요</span>
        <span className="meta">여러 개를 한꺼번에<span className="sep" aria-hidden="true" />큰 파일도 그대로</span>
      </div>
      <button type="button" className="btn lg" disabled={!onPick} onClick={onPick}><FolderIcon />파일 고르기</button>
    </div>
  );
}

export function UploadSkeleton() {
  return (
    <main className="pbody">
      <div className="pcol">
        <div className="up-title"><h1 className="ptitle">촬영본 올리기</h1></div>
        <DropZone />
        <section className="panel up-list"><div className="up-head"><span className="skeleton line short" /></div><UploadRowSkeleton /></section>
      </div>
    </main>
  );
}

export function UploadScreen({ projectId, catalog, onRetry, uploader, items, me }: Props) {
  const [media, setMedia] = useState<MediaState>({ status: 'loading' });
  const picker = useRef<HTMLInputElement>(null);
  const loadMedia = useCallback(() => {
    setMedia({ status: 'loading' });
    api.media(projectId).then((list) => setMedia({ status: 'ready', media: list }), () => setMedia({ status: 'error' }));
  }, [projectId]);
  useEffect(() => { loadMedia(); void uploader.load(projectId); }, [loadMedia, uploader, projectId]);
  const refreshMedia = useCallback(() => { api.media(projectId).then((list) => setMedia({ status: 'ready', media: list }), () => undefined); }, [projectId]);
  const jobs = useJobProgress(media.status === 'ready' ? media.media : [], refreshMedia);
  const [notes, setNotes] = useState<Map<string, string>>(new Map());
  const reprocess = async (target: Media) => {
    try {
      await api.retryMedia(target.id);
      setMedia((old) => (old.status === 'ready' ? { ...old, media: old.media.map((m) => (m.id === target.id ? { ...m, status: 'transcoding' } : m)) } : old));
    } catch (error) {
      setNotes((old) => new Map(old).set(target.id, error instanceof ApiError && error.status === 409 ? '이미 처리 중이에요' : '다시 처리하지 못했어요'));
    }
    refreshMedia();
  };

  if (catalog.status === 'error') return <main className="pbody"><div className="pcol"><LoadError message="프로젝트 목록을 불러오지 못했어요" onRetry={onRetry} /></div></main>;
  const project = catalog.status === 'ready' ? catalog.projects.find((p) => p.id === projectId) : undefined;
  if (catalog.status === 'ready' && !project) {
    return <main className="pbody"><div className="pcol"><div className="empty"><span className="t">프로젝트를 찾을 수 없어요</span><a className="btn" href="/" onClick={followLink}>프로젝트 목록</a></div></div></main>;
  }
  const category = project && catalog.status === 'ready' ? catalog.categories.find((c) => c.id === project.category_id) : undefined;
  const siblings = project && catalog.status === 'ready' ? catalog.projects.filter((p) => p.category_id === project.category_id && p.status === 'open') : [];

  const mine = items.filter((item) => item.projectId === projectId);
  const stalled = mine.filter((item) => item.state === 'stalled');
  const active = mine.filter((item) => item.state === 'queued' || item.state === 'uploading' || item.state === 'verifying');
  const tracked = new Set(mine.map((item) => item.mediaId));
  const uploaded = media.status === 'ready' ? media.media.filter((m) => isSource(m) && !tracked.has(m.id)) : [];
  const total = active.reduce((sum, item) => sum + item.size, 0);
  const sent = active.reduce((sum, item) => sum + item.sentBytes, 0);
  const rate = active.reduce((sum, item) => sum + item.bytesPerSecond, 0);
  const left = formatLeft(total - sent, rate);
  const pick = () => picker.current?.click();
  const add = (files: FileList | null) => { if (files?.length) void uploader.add(projectId, [...files]); };
  const actions = { pause: (key: string) => uploader.pause(key), retry: (key: string) => uploader.retry(key), remove: (key: string) => void uploader.remove(key) };

  const dropZone = <DropZone onPick={pick} onFiles={add} />;

  return (
    <main className="pbody">
      <div className="pcol">
        <input ref={picker} type="file" multiple hidden onChange={(event) => { add(event.target.files); event.target.value = ''; }} />
        <div className="up-title">
          <h1 className="ptitle grow">촬영본 올리기</h1>
          {siblings.length > 1 && siblings.length <= MAX_DEST && (
            <div className="dest">
              <span className="meta">올릴 곳</span>
              <span className="crumb"><FolderIcon /><span className="ell">{category?.name}</span></span>
              <span className="crumb-sep" aria-hidden="true">/</span>
              <div className="seg-box">
                <nav className="seg wrap" aria-label="프로젝트">
                  {siblings.map((p) => <a key={p.id} href={projectPath(p.id)} onClick={followLink} className={p.id === projectId ? 'on' : undefined} aria-current={p.id === projectId ? 'page' : undefined}><span className="ell">{p.title}</span></a>)}
                </nav>
              </div>
            </div>
          )}
        </div>
        {stalled.length > 0 && (
          <div className="banner warn">
            <WarnIcon large />
            <div className="grow stack g1">
              <strong>멈춘 파일 {stalled.length}개</strong>
              <span className="meta">같은 파일을 다시 고르면 남은 조각부터 올려요</span>
            </div>
            <button type="button" className="btn lg primary" onClick={pick}><FolderIcon />파일 다시 고르기</button>
          </div>
        )}
        {stalled.length === 0 && dropZone}
        <section className="panel up-list" aria-label="올린 파일">
          <div className="up-head">
            <span className="section-label">내가 올린 파일 {mine.length + uploaded.length}</span>
            <span className="sp" />
            {active.length > 0 && (
              <div className="row g3 up-total">
                <div className="bar total"><i style={{ width: `${total ? (sent / total) * 100 : 0}%` }} /></div>
                <span>남은 {formatBytes(total - sent)}</span>
                {rate > 0 && <span className="meta">{left}<span className="sep" aria-hidden="true" />{formatRate(rate)}</span>}
              </div>
            )}
          </div>
          {media.status === 'loading' && <UploadRowSkeleton />}
          {media.status === 'error' && <LoadError message="올린 파일 목록을 불러오지 못했어요" onRetry={loadMedia} />}
          {mine.map((item) => <UploadRow key={item.key} item={item} actions={actions} />)}
          {uploaded.map((m) => <MediaRow key={m.id} media={m} job={jobs.get(m.id)} note={notes.get(m.id) ?? null} onReprocess={me.role === 'worker' ? null : () => void reprocess(m)} />)}
          {media.status === 'ready' && mine.length + uploaded.length === 0 && <p className="meta up-empty">아직 올린 파일이 없어요</p>}
          {active.length > 0 && (
            <div className="up-note meta"><InfoIcon /><span>창을 닫으면 멈춰요. 다시 열고 같은 파일을 고르면 남은 조각부터 올려요.</span></div>
          )}
        </section>
        {stalled.length > 0 && dropZone}
      </div>
    </main>
  );
}
