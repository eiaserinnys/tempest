import { editorPath, followLink, importPath } from '../router';

export function EditorTabs({ projectId, here }: { projectId: string; here: 'edit' | 'import' }) {
  const tab = (key: 'edit' | 'import', href: string, label: string) => (
    <a href={href} onClick={followLink} className={here === key ? 'on' : undefined} aria-current={here === key ? 'page' : undefined}>{label}</a>
  );
  return (
    <nav className="seg ed-tabs" aria-label="편집기">
      {tab('edit', editorPath(projectId), '편집')}
      {tab('import', importPath(projectId), 'Premiere에서 가져오기')}
    </nav>
  );
}
