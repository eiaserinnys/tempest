import { useState } from 'react';
import { api, type Project } from '../api';
import { PencilIcon, VideoIcon } from '../icons';
import { KINDS } from '../kinds';
import { editorPath, followLink, projectPath } from '../router';
import { InlineEdit, useRestoringFocus } from './inline-edit';

type Props = { project: Project; files: number; canEdit: boolean; onChanged: () => Promise<void> };

export function ProjectCard({ project, files, canEdit, onChanged }: Props) {
  const kind = KINDS[project.kind];
  const [editing, setEditing] = useState(false);
  const rename = useRestoringFocus(editing);
  return (
    <article className="pcard">
      <div className={kind.vertical ? 'poster vert' : 'poster'}>
        <span className="poster-frame" aria-hidden="true"><VideoIcon large /></span>
        <span className="kind badge on-scrim"><span className="kind-dot" style={{ background: kind.color }} />{kind.label}</span>
      </div>
      <div className="stack g1">
        <div className="pcard-title">
          {editing
            ? <InlineEdit label="프로젝트 이름" initial={project.title} onSave={async (title) => { await api.renameProject(project.id, title); await onChanged(); }} onDone={() => setEditing(false)} />
            : <a className="t ell pcard-link" href={canEdit ? editorPath(project.id) : projectPath(project.id)} onClick={followLink}>{project.title}</a>}
          {canEdit && !editing && (
            <button ref={rename} type="button" className="ibtn" aria-label="프로젝트 이름 바꾸기" title="이름 바꾸기" onClick={() => setEditing(true)}><PencilIcon /></button>
          )}
        </div>
        <span className="meta ell">
          {kind.frame}
          {kind.rate && <><span className="sep" aria-hidden="true" />{kind.rate}</>}
          <span className="sep" aria-hidden="true" />파일 {files}
          {project.status === 'closed' && <><span className="sep" aria-hidden="true" />닫음</>}
        </span>
      </div>
    </article>
  );
}
