import { useMemo, useRef, useState } from 'react';
import { Splitter } from '../ui/splitter';
import { api, ApiError, type Me, type Media } from '../api';
import type { Catalog } from '../catalog';
import { readFailure } from '../doc/batch';
import { FileIcon, InfoIcon, RetryIcon, UploadIcon, WarnIcon } from '../icons';
import { kindView } from '../kinds';
import { rateLabel } from '../screens/rates';
import { editorPath, followLink, navigate } from '../router';
import { LoadError } from '../screens/projects';
import { useRadioGroup } from '../screens/radio';
import { NoticeBar, Person } from '../ui/controls';
import type { Uploader, UploadView } from '../upload/uploader';
import { usePrproj, type ParseJob } from './data';
import { MapTable } from './map-table';
import { mapRows, outsideMissing, planOf, tracksOf, type RowState } from './model';
import './prproj.css';
import { SequencePicker } from './sequence-picker';
import { ImportSide } from './side';

type Props = { me: Me; projectId: string; catalog: Catalog; onRetry: () => void; uploader: Uploader; items: UploadView[] };
type Filter = 'all' | RowState;
const FILTERS = ['all', 'ok', 'missing', 'same', 'generated'] as const;
const FILTER_LABEL: Record<Filter, string> = { all: '전체', ok: '맞음', missing: '없음', same: '이름 같음', generated: '생성 미디어' };

function TableSkeleton() {
  return <div className="stack map-skel" aria-hidden="true">{[0, 1, 2, 3].map((n) => <span key={n} className="skeleton line" />)}</div>;
}

export function PrprojSkeleton() {
  return (
    <main className="imp" aria-busy="true" aria-label="불러오는 중">
      <div className="ed-bar"><span className="skeleton line short" /></div>
      <div className="imp-body">
        <section className="panel imp-main"><div className="srcfile"><span className="fi" /><span className="skeleton line" /></div><TableSkeleton /></section>
        <aside className="panel imp-side"><span className="skeleton line" /></aside>
      </div>
    </main>
  );
}

function when(job: ParseJob | null) {
  if (!job) return null;
  const at = new Date(job.created_at);
  return at.toDateString() === new Date().toDateString() ? '오늘' : at.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

export function PrprojScreen({ me, projectId, catalog, onRetry, uploader, items }: Props) {
  const project = catalog.status === 'ready' ? catalog.projects.find((p) => p.id === projectId) : undefined;
  const scope = useMemo(() => (catalog.status === 'ready' && project ? catalog.projects.filter((p) => p.category_id === project.category_id).map((p) => p.id) : [projectId]), [catalog, project, projectId]);
  const uploads = items.filter((item) => item.projectId === projectId);
  const data = usePrproj(projectId, scope, uploads);
  const [filter, setFilter] = useState<Filter>('all');
  const [exclude, setExclude] = useState<Set<string>>(new Set());
  const [others, setOthers] = useState(false);
  const [busy, setBusy] = useState(false);
  const prprojInput = useRef<HTMLInputElement>(null);
  const sourceInput = useRef<HTMLInputElement>(null);
  const filterRadio = useRadioGroup(FILTERS, filter, setFilter);
  const canEdit = me.role !== 'worker';

  const parse = data.parse.status === 'ready' ? data.parse.parse : null;
  const sequence = parse?.sequences.find((s) => s.id === data.sequenceId) ?? null;
  const pickSequence = (id: string) => { data.setSequenceId(id); setExclude(new Set()); setFilter('all'); };
  const projectNames = useMemo(() => new Map(catalog.status === 'ready' ? catalog.projects.map((p) => [p.id, p.title]) : []), [catalog]);
  const rows = parse && sequence && data.map.status === 'ready' ? mapRows(parse, sequence, data.map.map, exclude) : [];
  const counts = new Map<Filter, number>([['all', rows.length], ...(['ok', 'missing', 'same', 'generated'] as const).map((s) => [s, rows.filter((r) => r.state === s).length] as const)]);
  const shown = filter === 'all' ? rows : rows.filter((r) => r.state === filter);
  const blocked = (counts.get('missing') ?? 0) + (counts.get('same') ?? 0);
  const plan = parse && sequence ? planOf(sequence, parse.ticks_per_second, exclude) : null;
  const outside = parse && sequence ? outsideMissing(parse, sequence, new Set(data.library.map((m) => m.name.toLowerCase()))) : 0;
  const file = data.files.status === 'ready' ? data.files.files.find((m) => m.id === data.fileId) ?? null : null;
  const otherFiles = data.files.status === 'ready' ? data.files.files.filter((m) => m.id !== data.fileId) : [];
  const sendingPrproj = uploads.find((u) => u.name.toLowerCase().endsWith('.prproj') && u.state !== 'done');
  const kind = catalog.status === 'ready' ? kindView(catalog.kinds, project?.kind) : undefined;

  const pickFile = (m: Media) => { data.setFileId(m.id); setOthers(false); setExclude(new Set()); };
  const upload = (files: FileList | null) => { if (files?.length) void uploader.add(projectId, [...files]); };
  const importCuts = async () => {
    if (!data.fileId || !sequence) return;
    setBusy(true);
    try {
      const { version } = await api.doc(projectId);
      await api.importPrproj(projectId, { media_id: data.fileId, sequence: sequence.id, exclude_tracks: [...exclude], base_version: version });
      navigate(editorPath(projectId));
    } catch (error) {
      const body = error instanceof ApiError ? error.body : {};
      if (Array.isArray(body.unmatched)) { data.setNotice({ kind: 'rejected', text: '정할 파일이 남았어요' }); void data.remap(); }
      else if (Array.isArray(body.too_short)) data.setNotice({ kind: 'rejected', text: `컷보다 짧은 소스가 있어요: ${(body.too_short as { name: string }[]).map((s) => s.name).join(', ')}` });
      else data.setNotice(readFailure(error).notice);
    } finally { setBusy(false); }
  };

  if (catalog.status === 'error') return <main className="imp solo"><LoadError message="프로젝트 목록을 불러오지 못했어요" onRetry={onRetry} /></main>;
  if (catalog.status === 'ready' && !project) return <main className="imp solo"><div className="empty"><span className="t">프로젝트를 찾을 수 없어요</span><a className="btn" href="/" onClick={followLink}>프로젝트 목록</a></div></main>;
  if (!project) return <PrprojSkeleton />;

  const uploadButton = <button type="button" className="btn" disabled={!canEdit} onClick={() => prprojInput.current?.click()}><UploadIcon />.prproj 올리기</button>;
  const parsing = data.parse.status === 'parsing' || data.parse.status === 'loading' || Boolean(sendingPrproj);

  return (
    <main className="imp">
      <input ref={prprojInput} type="file" accept=".prproj" hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      <input ref={sourceInput} type="file" hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      <div className="ed-bar">
        <h1 className="ed-title ell">{project.title}</h1>
        <span className="badge kind-badge"><span className="kind-dot" style={{ background: kind?.color }} /><span className="ell">{kind?.label}</span><span className="sep" aria-hidden="true" />{project.sequence.w}×{project.sequence.h}<span className="sep" aria-hidden="true" />{rateLabel(project.sequence.out_fps)}</span>
        <span className="sp" />
        {uploadButton}
        <NoticeBar notice={data.notice} onClose={() => data.setNotice(null)} />
      </div>
      <div className="imp-body">
        <section className="panel imp-main" aria-label="대응표">
          {data.files.status === 'error' && <LoadError message="올린 .prproj를 불러오지 못했어요" onRetry={() => void data.reloadFiles()} />}
          {data.files.status === 'ready' && !file && !sendingPrproj && <div className="empty"><span className="t">올린 .prproj가 없어요</span>{uploadButton}</div>}
          {(file || sendingPrproj) && (
            <div className="srcfile">
              <span className="fi"><FileIcon /></span>
              <div className="stack g1 grow">
                <strong className="ell selectable">{sendingPrproj?.name ?? file?.name}</strong>
                <span className="meta row">
                  {sendingPrproj ? `올리는 중 ${sendingPrproj.size ? Math.floor((sendingPrproj.sentBytes / sendingPrproj.size) * 100) : 0}%` : <>
                    {file && <Person by={file.uploaded_by} />}
                    {data.parse.status === 'ready' && <><span className="sep" aria-hidden="true" />{when(data.parse.job)}<span className="sep" aria-hidden="true" />시퀀스 {data.parse.parse.sequences.length}</>}
                    {parsing && <><span className="sep" aria-hidden="true" />해석 중</>}
                  </>}
                </span>
              </div>
              {otherFiles.length > 0 && <button type="button" className="btn ghost" aria-expanded={others} onClick={() => setOthers(!others)}><RetryIcon />다른 파일</button>}
            </div>
          )}
          {others && (
            <div className="pick-list files" role="group" aria-label="다른 파일" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOthers(false); } }}>
              {otherFiles.map((m) => <button key={m.id} type="button" className="menu-item" onClick={() => pickFile(m)}><FileIcon /><span className="grow ell">{m.name}</span><Person by={m.uploaded_by} /></button>)}
            </div>
          )}
          {data.parse.status === 'failed' && (
            <div className="load-error" role="alert">
              <WarnIcon large /><span className="grow">.prproj를 읽지 못했어요</span>
              {canEdit && <button type="button" className="btn" onClick={() => void data.retry()}><RetryIcon />다시 처리</button>}
            </div>
          )}
          {parsing && file && <TableSkeleton />}
          {parse && sequence && (
            <>
              <div className="row g3 imp-tools">
                <SequencePicker sequences={parse.sequences} tps={parse.ticks_per_second} value={sequence.id} onChange={pickSequence} />
                <div className="seg wrap" role="radiogroup" aria-label="대응">
                  {FILTERS.map((f) => <button key={f} type="button" className={filter === f ? 'on' : undefined} {...filterRadio(f)}>{FILTER_LABEL[f]} <span className="n">{counts.get(f) ?? 0}</span></button>)}
                </div>
              </div>
              {outside > 0 && <div className="banner info"><InfoIcon /><span className="grow">시퀀스 밖에서 못 찾은 파일 {outside}개는 가져오기를 막지 않아요</span></div>}
              {data.map.status === 'loading' && <TableSkeleton />}
              {data.map.status === 'error' && <LoadError message="대응표를 만들지 못했어요" onRetry={() => void data.remap()} />}
              {data.map.status === 'ready' && (
                <div className="map-scroll">
                  <MapTable rows={shown} library={data.library} projectNames={projectNames} uploads={uploads} canEdit={canEdit} onBind={data.bind} onUpload={() => sourceInput.current?.click()} />
                  {shown.length === 0 && <p className="meta map-none">{rows.length ? '이 상태의 파일이 없어요' : '가져올 파일이 없어요'}</p>}
                </div>
              )}
            </>
          )}
        </section>
        <Splitter screen="import" name="right" label="가져오기 요약 크기" target=".imp-side" neighbor=".imp-main" variable="--split-right" edge="start" min={300} neighborMin={675} />
        <ImportSide plan={plan} pending={parsing} tracks={sequence ? tracksOf(sequence) : []} exclude={exclude} blocked={data.map.status === 'ready' ? blocked : null} busy={busy} canEdit={canEdit}
          onExclude={(name, off) => setExclude((old) => { const next = new Set(old); if (off) next.add(name); else next.delete(name); return next; })} onImport={() => void importCuts()} />
      </div>
    </main>
  );
}
