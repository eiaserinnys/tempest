import { VideoIcon } from '../icons';
import { editorPath, finalPath, followLink } from '../router';

export function ProjectTabs({ projectId, here }: { projectId: string; here: 'editor' | 'final' }) {
  const tab = (name: 'editor' | 'final', href: string, label: string) => (
    <a href={href} onClick={followLink} className={here === name ? 'on' : undefined} aria-current={here === name ? 'page' : undefined}>{label}</a>
  );
  return (
    <nav className="seg screen-tabs" aria-label="프로젝트 화면">
      {tab('editor', editorPath(projectId), '편집')}
      {tab('final', finalPath(projectId), '완성본')}
    </nav>
  );
}

export function RenderLink({ projectId }: { projectId: string }) {
  return <a className="btn primary render-link" href={finalPath(projectId, true)} onClick={followLink}><VideoIcon />렌더</a>;
}
