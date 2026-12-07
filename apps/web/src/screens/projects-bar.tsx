import type { ReactNode } from 'react';
import type { ProjectKind } from '../api';
import { SearchIcon } from '../icons';
import { useRadioGroup } from './radio';

type Props = {
  kinds: ProjectKind[] | null;
  kind: string;
  onKind: (kind: string) => void;
  count: number | null;
  query: string;
  onQuery: (query: string) => void;
  disabled?: boolean;
  failed?: boolean;
  edit?: ReactNode;
  children?: ReactNode;
};

export function ProjectsBar({ kinds, kind, onKind, count, query, onQuery, disabled, failed, edit, children }: Props) {
  const filters = [{ id: 'all', name: '전체' }, ...(kinds ?? [])];
  const kindRadio = useRadioGroup(filters.map((item) => item.id), kind, onKind);
  return (
    <div className="proj-bar">
      <h1 className="panel-title page-title">프로젝트</h1>
      <div className="seg-box">
        <div className="seg wrap" role="radiogroup" aria-label="종류">
          {filters.map((item) => (
            <button key={item.id} type="button" disabled={disabled} className={kind === item.id ? 'on' : undefined} {...kindRadio(item.id)}>
              {item.name}{item.id === 'all' && count !== null && <span className="n">{count}</span>}
            </button>
          ))}
          {!kinds && !failed && [0, 1].map((n) => <span key={n} className="skeleton kind-bone" aria-hidden="true" />)}
        </div>
        {edit}
      </div>
      <span className="sp" />
      <label className="input search">
        <SearchIcon />
        <input type="search" aria-label="프로젝트 찾기" placeholder="프로젝트 찾기" disabled={disabled} value={query} onChange={(event) => onQuery(event.target.value)} />
      </label>
      {children}
    </div>
  );
}

export function KindEditButton({ disabled, onClick }: { disabled?: boolean; onClick?: () => void }) {
  return <button type="button" className="btn" disabled={disabled} onClick={onClick}>종류 편집</button>;
}
