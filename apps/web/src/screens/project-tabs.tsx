import { VideoIcon } from '../icons';
import { editorPath, finalPath, followLink, importPath } from '../router';

export type ProjectTab = 'edit' | 'import' | 'final';

export function ProjectTabs({ projectId, here, canImport }: { projectId: string; here: ProjectTab; canImport: boolean }) {
  const tab = (key: ProjectTab, href: string, label: string, short?: string) => (
    <a href={href} onClick={followLink} className={here === key ? 'on' : undefined} aria-current={here === key ? 'page' : undefined} aria-label={short && label}>
      {short ? <><span className="tab-full">{label}</span><span className="tab-short" aria-hidden="true">{short}</span></> : label}
    </a>
  );
  return (
    <nav className="seg ed-tabs" aria-label="편집기">
      {tab('edit', editorPath(projectId), '편집')}
      {canImport && tab('import', importPath(projectId), 'Premiere에서 가져오기', '가져오기')}
      {tab('final', finalPath(projectId), '완성본')}
    </nav>
  );
}

export function RenderLink({ projectId }: { projectId: string }) {
  return <a className="btn primary render-link" href={finalPath(projectId, true)} onClick={followLink} aria-label="렌더" title="렌더"><VideoIcon /><span className="hdr-label">렌더</span></a>;
}
