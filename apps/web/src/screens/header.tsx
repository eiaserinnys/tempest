import type { ReactNode } from 'react';
import type { Me } from '../api';
import { followLink, libraryPath, parseRoute, usePathname } from '../router';

export type Crumb = { label: string; href?: string };

function person(me: Me) {
  if (me.role === 'worker') return '작업자';
  return me.email ?? me.actor ?? me.role;
}

export function Header({ me, crumbs, tabs, action }: { me: Me | null; crumbs: Crumb[]; tabs?: ReactNode; action?: ReactNode }) {
  const name = me && person(me);
  const route = parseRoute(usePathname());
  const here = route.name === 'library' || route.name === 'source' ? 'library' : 'projects';
  const browse = me?.role !== 'worker';
  return (
    <header className={tabs ? 'ptop has-tabs' : 'ptop'}>
      <a className="home" href="/" onClick={followLink}>
        <span className="brand" aria-hidden="true">편</span><strong>편집기</strong>
      </a>
      {browse && (
        <nav className="seg top-nav" aria-label="화면">
          <a href="/" onClick={followLink} className={here === 'projects' ? 'on' : undefined} aria-current={here === 'projects' ? 'page' : undefined}>프로젝트</a>
          <a href={libraryPath()} onClick={followLink} className={here === 'library' ? 'on' : undefined} aria-current={here === 'library' ? 'page' : undefined}>라이브러리</a>
        </nav>
      )}
      {crumbs.length > 0 && <span className="vsep" />}
      <nav className="path" aria-label="경로">
        {crumbs.map((crumb, index) => (
          <span key={index} className="path-part">
            {index > 0 && <span className="crumb-sep" aria-hidden="true">/</span>}
            {crumb.href
              ? <a className="crumb ell" href={crumb.href} onClick={followLink}>{crumb.label}</a>
              : <span className="crumb ell" aria-current={index === crumbs.length - 1 ? 'page' : undefined}>{crumb.label}</span>}
          </span>
        ))}
      </nav>
      {tabs}
      <span className="sp" />
      {action}
      {name && (
        <span className="who-me" title={name}>
          <span className="av me" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
          <span className="ell who-name">{name}</span>
        </span>
      )}
    </header>
  );
}
