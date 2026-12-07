import { useCallback, useEffect, useRef, useState, type DragEvent, type Ref } from 'react';
import { api, ApiError, type Me, type Media } from '../api';
import type { Catalog } from '../catalog';
import { formatBytes, formatLeft, formatRate } from '../format';
import { CloseIcon, FolderIcon, FolderUpIcon, InfoIcon, UploadIcon, WarnIcon } from '../icons';
import { followLink, projectPath } from '../router';
import { expandEntries, sortFiles, type Sorted } from '../upload/folder';
import type { Uploader, UploadView } from '../upload/uploader';
import { useJobProgress } from '../library/jobs';
import { isSource } from '../library/model';
import { NoticeBar } from '../ui/controls';
import { InviteLinks } from './invite-links';
import { MediaMenu, type Destination } from './media-menu';
import { failedToast, phrases, trashFailure, type Origin, type Toast } from './media-notice';
import { LoadError } from './projects';
import { MediaRow, UploadRow } from './upload-row';

type Props = { projectId: string; catalog: Catalog; onRetry: () => void; uploader: Uploader; items: UploadView[]; me: Me };
const MAX_DEST = 4;
type MediaState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; media: Media[] };

export function UploadRowSkeleton() {
  return <div className="up-row" aria-busy="true"><span className="fico" /><div className="stack g1 up-name"><span className="skeleton line" /><span className="skeleton line short" /></div></div>;
}

type DropProps = { onPick?: () => void; onFiles?: (files: FileList) => void; onPickFolder?: () => void; onFolders?: (entries: FileSystemEntry[]) => void; folderButton?: Ref<HTMLButtonElement>; pickButton?: Ref<HTMLButtonElement> };

function DropZone({ onPick, onFiles, onPickFolder, onFolders, folderButton, pickButton }: DropProps) {
  const [dragging, setDragging] = useState(false);
  const over = (event: DragEvent) => { if (!onFiles) return; event.preventDefault(); setDragging(true); };
  const drop = (event: DragEvent) => {
    if (!onFiles) return;
    event.preventDefault(); setDragging(false);
    const entries = [...event.dataTransfer.items].map((item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
    if (onFolders && entries.some((entry) => entry.isDirectory)) onFolders(entries);
    else onFiles(event.dataTransfer.files);
  };
  return (
    <div className={dragging ? 'up-drop drag' : 'up-drop'} onDragOver={over} onDragLeave={() => setDragging(false)} onDrop={drop}>
      <div className="big-ico"><UploadIcon /></div>
      <div className="grow stack g1">
        <span className="t">파일이나 폴더를 여기에 끌어 놓으세요</span>
        <span className="meta">여러 개를 한꺼번에<span className="sep" aria-hidden="true" />큰 파일도 그대로</span>
      </div>
      <button ref={pickButton} type="button" className="btn lg" disabled={!onPick} onClick={onPick}><FolderIcon />파일 고르기</button>
      <button ref={folderButton} type="button" className="btn lg" disabled={!onPickFolder} onClick={onPickFolder}><FolderUpIcon />폴더 고르기</button>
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

const isActive = (item: Props['items'][number]) => item.state === 'queued' || item.state === 'uploading' || item.state === 'verifying';

export function UploadScreen({ projectId, catalog, onRetry, uploader, items, me }: Props) {
  const [media, setMedia] = useState<MediaState>({ status: 'loading' });
  const picker = useRef<HTMLInputElement>(null);
  const folderPicker = useRef<HTMLInputElement>(null);
  const folderButton = useRef<HTMLButtonElement>(null);
  const [folderNote, setFolderNote] = useState<{ skipped: string[]; unread: boolean }>({ skipped: [], unread: false });
  const noteBox = useRef<HTMLDivElement>(null);
  const uploading = items.some((item) => item.projectId === projectId && isActive(item));
  const revealNote = () => noteBox.current?.scrollIntoView({ block: 'nearest' });
  useEffect(() => { revealNote(); }, [folderNote]);
  useEffect(() => { if (uploading) revealNote(); }, [uploading]);
  const loadMedia = useCallback(() => {
    setMedia({ status: 'loading' });
    api.media(projectId).then((list) => setMedia({ status: 'ready', media: list }), () => setMedia({ status: 'error' }));
  }, [projectId]);
  useEffect(() => { loadMedia(); void uploader.load(projectId); }, [loadMedia, uploader, projectId]);
  const refreshMedia = useCallback(() => { api.media(projectId).then((list) => setMedia({ status: 'ready', media: list }), () => undefined); }, [projectId]);
  const jobs = useJobProgress(media.status === 'ready' ? media.media : [], refreshMedia);
  const [notes, setNotes] = useState<Map<string, string>>(new Map());
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<Toast | null>(null);
  const [refocus, setRefocus] = useState<string | null>(null);
  const toastAction = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLElement>(null);
  const pickButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (toast?.action?.focus) toastAction.current?.focus(); }, [toast]);
  useEffect(() => {
    if (!refocus) return;
    const button = document.querySelector<HTMLElement>(`[data-media="${refocus}"] .row-menu > .ibtn`);
    if (button) { button.focus(); setRefocus(null); }
  });
  const hide = (mediaId: string) => {
    setGone((old) => new Set(old).add(mediaId));
    setMedia((old) => (old.status === 'ready' ? { ...old, media: old.media.filter((m) => m.id !== mediaId) } : old));
  };
  const show = (mediaId: string) => {
    setGone((old) => { const next = new Set(old); next.delete(mediaId); return next; });
    refreshMedia();
    setRefocus(mediaId);
  };
  const menuButtons = () => [...(list.current?.querySelectorAll<HTMLElement>('.row-menu > .ibtn') ?? [])];
  const menuOf = (buttons: HTMLElement[], mediaId: string) => buttons.findIndex((button) => button.closest(`[data-media="${mediaId}"]`));
  const origin = (mediaId: string) => ({ mediaId, slot: menuOf(menuButtons(), mediaId) });
  const closeToast = ({ mediaId, slot }: Toast) => {
    const buttons = menuButtons();
    const target = buttons[menuOf(buttons, mediaId)] ?? buttons[Math.min(slot, buttons.length - 1)] ?? pickButton.current;
    target?.focus({ preventScroll: true });
    setToast(null);
  };
  const trash = async (mediaId: string, name: string) => {
    setToast(null);
    try { await api.deleteMedia(mediaId); } catch (error) { setToast(trashFailure(origin(mediaId), error, () => void trash(mediaId, name))); return; }
    const from = origin(mediaId);
    hide(mediaId);
    setToast({ ...from, notice: { kind: 'info', text: phrases([{ name }, ' 지웠어요']) }, action: { label: '되돌리기', focus: true, run: () => void restore(from) } });
  };
  const restore = async (from: Origin) => {
    try { await api.restoreMedia(from.mediaId); } catch { setToast(failedToast(from, '되돌리지 못했어요', () => void restore(from))); return; }
    setToast(null);
    show(from.mediaId);
  };
  const move = async (mediaId: string, name: string, to: Destination) => {
    setToast(null);
    try { await api.moveMedia(mediaId, to.id); } catch { setToast(failedToast(origin(mediaId), '옮기지 못했어요', () => void move(mediaId, name, to))); return; }
    const from = origin(mediaId);
    hide(mediaId);
    setToast({ ...from, notice: { kind: 'info', text: phrases([{ name }, ' 옮겼어요'], ['(', { name: to.title }, ')']) }, action: { label: '되돌리기', focus: true, run: () => void moveBack(from) } });
  };
  const moveBack = async (from: Origin) => {
    try { await api.moveMedia(from.mediaId, projectId); } catch { setToast(failedToast(from, '되돌리지 못했어요', () => void moveBack(from))); return; }
    setToast(null);
    show(from.mediaId);
  };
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

  const mine = items.filter((item) => item.projectId === projectId && !(item.mediaId && gone.has(item.mediaId)));
  const others: Destination[] = siblings.filter((p) => p.id !== projectId).map((p) => ({ id: p.id, title: p.title }));
  const menu = (mediaId: string, name: string) => (
    <MediaMenu onTrash={() => void trash(mediaId, name)} destinations={others} onMove={me.role === 'director' ? (to) => void move(mediaId, name, to) : null} />
  );
  const stalled = mine.filter((item) => item.state === 'stalled');
  const active = mine.filter(isActive);
  const tracked = new Set(mine.map((item) => item.mediaId));
  const actor = me.email ?? me.actor;
  const shown = media.status === 'ready' ? media.media.filter((m) => isSource(m) && !tracked.has(m.id)) : [];
  const uploaded = shown.filter((m) => m.uploaded_by === actor);
  const teammates = shown.filter((m) => m.uploaded_by !== actor);
  const total = active.reduce((sum, item) => sum + item.size, 0);
  const sent = active.reduce((sum, item) => sum + item.sentBytes, 0);
  const rate = active.reduce((sum, item) => sum + item.bytesPerSecond, 0);
  const left = formatLeft(total - sent, rate);
  const pick = () => picker.current?.click();
  const add = (files: FileList | null) => { if (files?.length) void uploader.add(projectId, [...files]); };
  const addSorted = ({ files, skipped }: Sorted) => {
    setFolderNote({ skipped, unread: false });
    if (files.length) void uploader.add(projectId, files);
  };
  const dropFolders = (entries: FileSystemEntry[]) => { expandEntries(entries).then(addSorted, () => setFolderNote({ skipped: [], unread: true })); };
  const pickFolder = () => folderPicker.current?.click();
  const closeNote = () => { setFolderNote({ skipped: [], unread: false }); folderButton.current?.focus(); };
  const actions = { pause: (key: string) => uploader.pause(key), retry: (key: string) => uploader.retry(key), remove: (key: string) => void uploader.remove(key) };

  const dropArea = (
    <>
      <DropZone onPick={pick} onFiles={add} onPickFolder={pickFolder} onFolders={dropFolders} folderButton={folderButton} pickButton={pickButton} />
      {(folderNote.skipped.length > 0 || folderNote.unread) && (
        <div ref={noteBox} className="banner warn folder-note" role="status">
          <WarnIcon large />
          <div className="grow stack g1">
            <strong>{folderNote.unread ? '폴더를 읽지 못했어요' : `건너뛴 파일 ${folderNote.skipped.length}개`}</strong>
            {folderNote.unread
              ? <span className="meta">다시 끌어 놓거나 폴더 고르기를 눌러 주세요</span>
              : <span className="meta skipped-names selectable">{folderNote.skipped.join(', ')}</span>}
          </div>
          <button type="button" className="ibtn" aria-label="알림 닫기" title="닫기" onClick={closeNote}><CloseIcon /></button>
        </div>
      )}
    </>
  );

  return (
    <main className="pbody">
      <div className="pcol">
        <input ref={picker} type="file" multiple hidden onChange={(event) => { add(event.target.files); event.target.value = ''; }} />
        <input ref={folderPicker} type="file" hidden {...{ webkitdirectory: '' }} onChange={(event) => { if (event.target.files?.length) addSorted(sortFiles([...event.target.files])); event.target.value = ''; }} />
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
        {stalled.length === 0 && dropArea}
        <section ref={list} className="panel up-list" aria-label="올린 파일">
          <NoticeBar notice={toast?.notice ?? null} onClose={() => toast && closeToast(toast)}>
            {toast?.action && <button ref={toastAction} type="button" className="btn" onClick={toast.action.run}>{toast.action.label}</button>}
          </NoticeBar>
          <div className="up-group" role="group" aria-label="내가 올린 파일">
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
            {mine.map((item) => <UploadRow key={item.key} item={item} actions={actions} menu={item.mediaId ? menu(item.mediaId, item.name) : null} />)}
            {uploaded.map((m) => <MediaRow key={m.id} media={m} job={jobs.get(m.id)} note={notes.get(m.id) ?? null} onReprocess={me.role === 'worker' ? null : () => void reprocess(m)} menu={menu(m.id, m.name)} />)}
            {media.status === 'ready' && mine.length + uploaded.length === 0 && <p className="meta up-empty">아직 올린 파일이 없어요</p>}
            {active.length > 0 && (
              <div className="up-note meta"><InfoIcon /><span>창을 닫으면 멈춰요. 다시 열고 같은 파일을 고르면 남은 조각부터 올려요.</span></div>
            )}
          </div>
          {me.role !== 'worker' && media.status === 'ready' && (
            <div className="up-group" role="group" aria-label="팀원이 올린 파일">
              <div className="up-head"><span className="section-label">팀원이 올린 파일 {teammates.length}</span></div>
              {teammates.length === 0 && <p className="meta up-empty">아직 올린 파일이 없어요</p>}
              {teammates.map((m) => <MediaRow key={m.id} media={m} job={jobs.get(m.id)} note={notes.get(m.id) ?? null} onReprocess={() => void reprocess(m)} showUploader menu={menu(m.id, m.name)} />)}
            </div>
          )}
        </section>
        {stalled.length > 0 && dropArea}
        {me.role === 'director' && project && catalog.status === 'ready' && (
          <InviteLinks projectId={projectId} projects={catalog.projects.filter((p) => p.category_id === project.category_id)} />
        )}
      </div>
    </main>
  );
}
