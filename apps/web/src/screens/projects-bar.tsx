import type { ReactNode } from 'react';
import type { ProjectKind } from '../api';
import { SearchIcon } from '../icons';
import { KIND_ORDER, KINDS } from '../kinds';
import { useRadioGroup } from './radio';

export type KindFilter = ProjectKind | 'all';
const KIND_FILTERS = ['all', ...KIND_ORDER] as const;

type Props = {
  kind: KindFilter;
  onKind: (kind: KindFilter) => void;
  count: number | null;
  query: string;
  onQuery: (query: string) => void;
  disabled?: boolean;
  children?: ReactNode;
};

export function ProjectsBar({ kind, onKind, count, query, onQuery, disabled, children }: Props) {
  const kindRadio = useRadioGroup(KIND_FILTERS, kind, onKind);
  return (
    <div className="proj-bar">
      <h1 className="panel-title page-title">프로젝트</h1>
      <div className="seg-box">
        <div className="seg wrap" role="radiogroup" aria-label="종류">
          {KIND_FILTERS.map((key) => (
            <button key={key} type="button" disabled={disabled} className={kind === key ? 'on' : undefined} {...kindRadio(key)}>
              {key === 'all' ? <>전체{count !== null && <span className="n">{count}</span>}</> : KINDS[key].label}
            </button>
          ))}
        </div>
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
