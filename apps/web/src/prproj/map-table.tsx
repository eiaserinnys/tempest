import { useState, type KeyboardEvent } from 'react';
import type { Media, PrprojCandidate } from '../api';
import { clock, probeOf } from '../doc/time';
import { formatBytes } from '../format';
import { CheckIcon, SearchIcon, UploadIcon } from '../icons';
import { useRadioGroup } from '../screens/radio';
import { Person } from '../ui/controls';
import type { UploadView } from '../upload/uploader';
import { folderOf, type MapRow, type RowState } from './model';

const BADGE: Record<RowState, { label: string; tone: string }> = {
  ok: { label: '맞음', tone: 'ok' }, missing: { label: '없음', tone: 'warn' }, same: { label: '이름 같음', tone: 'warn' }, generated: { label: '생성 미디어', tone: '' },
};
const PICK_LIMIT = 8;
const duration = (seconds: number | null | undefined) => (seconds === null || seconds === undefined ? '-' : clock(seconds, 2));

type Props = {
  rows: MapRow[]; library: Media[]; projectNames: Map<string, string>; uploads: UploadView[]; canEdit: boolean;
  onBind: (ref: string, mediaId: string) => Promise<boolean>; onUpload: (row: MapRow) => void;
};

function Badge({ state }: { state: RowState }) {
  const { label, tone } = BADGE[state];
  return <span className={`badge ${tone}`}>{state === 'ok' ? <CheckIcon /> : <span className="dot" />}{label}</span>;
}

function Picker({ name, library, onPick, onClose }: { name: string; library: Media[]; onPick: (media: Media) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const needle = text.trim().toLowerCase();
  const found = library.filter((m) => !needle || m.name.toLowerCase().includes(needle)).slice(0, PICK_LIMIT);
  const keys = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } };
  return (
    <div className="pick" role="group" aria-label={`${name} 찾기`} onKeyDown={keys}>
      <label className="input"><SearchIcon /><input type="search" autoFocus aria-label="라이브러리 파일 찾기" placeholder="파일 이름" value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="pick-list">
        {found.map((m) => (
          <button key={m.id} type="button" className="menu-item" onClick={() => onPick(m)}>
            <span className="grow ell">{m.name}</span><Person by={m.uploaded_by} /><span className="meta">{duration(probeOf(m.probe)?.duration)}</span>
          </button>
        ))}
        {found.length === 0 && <span className="meta pick-none">맞는 파일이 없어요</span>}
      </div>
    </div>
  );
}

function Candidates({ row, library, projectNames, picked, onPick }: { row: MapRow; library: Map<string, Media>; projectNames: Map<string, string>; picked: string; onPick: (id: string) => void }) {
  const radio = useRadioGroup(row.candidates.map((c) => c.media_id), picked, onPick);
  const long = (c: PrprojCandidate) => c.duration !== null && c.duration >= row.needed;
  const sameProject = (c: PrprojCandidate) => row.candidates.some((o) => o !== c && o.project_id === c.project_id);
  const size = (c: PrprojCandidate) => library.get(c.media_id)?.size;
  return (
    <div className="stack g1" role="radiogroup" aria-label={`${row.name} 후보`}>
      {row.candidates.map((c) => (
        <button key={c.media_id} type="button" className={c.media_id === picked ? 'cand on' : 'cand'} {...radio(c.media_id)}>
          <span className={c.media_id === picked ? 'radio on' : 'radio'} aria-hidden="true" />
          {library.get(c.media_id) ? <Person by={library.get(c.media_id)!.uploaded_by} /> : <span className="ell">{c.name}</span>}
          <span className="meta ell cand-proj">{projectNames.get(c.project_id) ?? ''}</span>
          <span className="meta">{sameProject(c) && size(c) !== undefined && <>{formatBytes(size(c)!)}<span className="sep" aria-hidden="true" /></>}{duration(c.duration)}{long(c) && <><span className="sep" aria-hidden="true" />길이 맞음</>}</span>
        </button>
      ))}
    </div>
  );
}

export function MapTable({ rows, library, projectNames, uploads, canEdit, onBind, onUpload }: Props) {
  const [finding, setFinding] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const byId = new Map(library.map((m) => [m.id, m]));
  const focusNext = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('.map-tbl [data-act]:not([disabled]), .imp-go:not([disabled])')?.focus());
  const close = (ref: string) => { setFinding(null); requestAnimationFrame(() => document.querySelector<HTMLElement>(`.map-tbl tr[data-ref="${CSS.escape(ref)}"] [data-act=find]`)?.focus()); };
  const bind = async (ref: string, mediaId: string) => { if (await onBind(ref, mediaId)) { setFinding(null); focusNext(); } };
  const pickOf = (row: MapRow) => picks[row.ref] ?? row.candidates.find((c) => c.duration !== null && c.duration >= row.needed)?.media_id ?? row.candidates[0].media_id;
  const sending = (row: MapRow) => uploads.find((u) => u.name.toLowerCase() === row.name.toLowerCase() && u.state !== 'done');

  return (
    <table className="map-tbl">
      <colgroup><col className="c-state" /><col /><col className="c-lib" /><col className="c-len" /><col className="c-use" /><col className="c-act" /></colgroup>
      <thead><tr><th>상태</th><th>시퀀스가 쓰는 파일</th><th>라이브러리 파일</th><th className="num">길이</th><th>쓰는 컷</th><th aria-label="조작" /></tr></thead>
      <tbody>
        {rows.map((row) => {
          const media = row.mediaId ? byId.get(row.mediaId) : undefined;
          const upload = row.state === 'missing' ? sending(row) : undefined;
          return [
            <tr key={row.ref} data-ref={row.ref} data-name={row.name} data-state={row.state} className={row.state === 'missing' || row.state === 'same' ? 'open' : undefined}>
              <td className="t-state"><Badge state={row.state} /></td>
              <td className="t-name"><span className="ell selectable">{row.name}</span>{folderOf(row.path) && <span className="pth selectable">{folderOf(row.path)}</span>}</td>
              {row.state === 'same'
                ? <td className="t-lib" colSpan={2}><Candidates row={row} library={byId} projectNames={projectNames} picked={pickOf(row)} onPick={(id) => setPicks({ ...picks, [row.ref]: id })} /></td>
                : <>
                  <td className="t-lib">
                    {row.state === 'ok' && <span className="stack g1"><span className="ell selectable">{media?.name ?? row.name}</span>{media && <Person by={media.uploaded_by} />}</span>}
                    {row.state === 'missing' && <span className="meta">{upload ? `올리는 중 ${upload.size ? Math.floor((upload.sentBytes / upload.size) * 100) : 0}%` : '라이브러리에 없어요'}</span>}
                    {row.state === 'generated' && <span className="meta">가져오지 않아요</span>}
                  </td>
                  <td className="t-len num meta">{row.state === 'ok' ? duration(probeOf(media?.probe ?? null)?.duration) : '-'}</td>
                </>}
              <td className="t-use"><span className="meta">컷 {row.clips}</span></td>
              <td className="t-act">
                {canEdit && row.state === 'missing' && <div className="row acts">
                  <button type="button" className="btn" data-act="upload" onClick={() => onUpload(row)}><UploadIcon />올리기</button>
                  <button type="button" className="btn" data-act="find" aria-expanded={finding === row.ref} onClick={() => setFinding(finding === row.ref ? null : row.ref)}><SearchIcon />찾기</button>
                </div>}
                {canEdit && row.state === 'same' && <div className="row acts"><button type="button" className="btn primary" data-act="pick" onClick={() => void bind(row.ref, pickOf(row))}><CheckIcon />이걸로</button></div>}
              </td>
            </tr>,
            finding === row.ref && (
              <tr key={`${row.ref}:find`} className="pick-row">
                <td colSpan={6}><Picker name={row.name} library={library} onPick={(m) => void bind(row.ref, m.id)} onClose={() => close(row.ref)} /></td>
              </tr>
            ),
          ];
        })}
      </tbody>
    </table>
  );
}
