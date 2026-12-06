import type { Project } from '../api';
import { BackIcon, CheckIcon, FolderIcon, PlusIcon, SpinIcon } from '../icons';
import { editorPath, followLink } from '../router';
import { Picker } from '../ui/picker';
import { USED_REASON, type ProjectLibrary } from './data';

export function PickToggle({ library, mediaId, addLabel = '담기' }: { library: ProjectLibrary; mediaId: string; addLabel?: string }) {
  if (library.status === 'error') return null;
  const loading = library.status === 'loading';
  const added = library.used.has(mediaId);
  const used = library.used.get(mediaId) === true;
  const waiting = loading || library.pending.has(mediaId);
  const press = () => { if (waiting) return; if (added) library.remove(mediaId); else library.add([mediaId]); };
  return (
    <button type="button" className={added ? 'btn on pick-toggle' : 'btn pick-toggle'} aria-pressed={added} aria-disabled={waiting || undefined} disabled={used} title={used ? USED_REASON : undefined} onClick={press}>
      {waiting ? <SpinIcon /> : added ? <CheckIcon /> : <PlusIcon />}{added ? '담김' : addLabel}
    </button>
  );
}

type BarProps = { projects: Project[]; target: Project | undefined; onTarget: (id: string) => void; library: ProjectLibrary; shown: string[] };

export function PickBar({ projects, target, onTarget, library, shown }: BarProps) {
  const face = (text: string) => <span className="grow ell" title={text}>{text}</span>;
  const options = [{ id: '', title: '고르지 않음' }, ...[...projects].sort((a, b) => a.title.localeCompare(b.title, 'ko', { numeric: true }))]
    .map((project) => ({ id: project.id, content: face(project.title), face: <><span className="meta picker-n">담을 프로젝트</span>{face(project.title)}</> }));
  const waiting = shown.filter((id) => !library.used.has(id));
  const loading = library.status === 'loading';
  const busy = loading || shown.some((id) => library.pending.has(id));
  const blocked = loading || waiting.length === 0 || waiting.some((id) => library.pending.has(id));
  const icon = busy ? <SpinIcon /> : <PlusIcon />;
  return (
    <div className="lib-pick">
      <Picker className="pick-target" listLabel="담을 프로젝트" buttonLabel={`담을 프로젝트 ${target?.title ?? '고르지 않음'}`} icon={<FolderIcon />} options={options} value={target?.id ?? ''} onChange={onTarget} />
      {target && (
        <div className="lib-pick-actions">
          {library.status !== 'error' && (
            <button type="button" className="btn" aria-disabled={blocked || undefined} onClick={() => { if (!blocked) library.add(waiting); }}>
              <span className="swap">
                <span className={loading ? undefined : 'off'}>{loading ? icon : <PlusIcon />}보이는 소스 모두 담기</span>
                <span className={loading ? 'off' : undefined}>{loading ? <PlusIcon /> : icon}보이는 소스 {waiting.length}개 모두 담기</span>
              </span>
            </button>
          )}
          <a className="btn" href={editorPath(target.id)} onClick={followLink}><BackIcon />편집으로 돌아가기</a>
        </div>
      )}
    </div>
  );
}
