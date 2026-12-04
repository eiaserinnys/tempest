import type { Category, Project } from '../api';
import { useRadioGroup } from '../screens/radio';
import { Check, Person, Switch } from '../ui/controls';
import { LENGTHS, type LengthBand } from './data';

const BANDS = Object.keys(LENGTHS) as LengthBand[];
type Props = {
  categories: Category[]; category: string; onCategory: (id: string) => void;
  projects: Project[]; checked: Set<string>; onProject: (id: string, on: boolean) => void; projectCounts: Map<string, number>;
  uploaders: [string, number][]; hidden: Set<string>; onUploader: (by: string, on: boolean) => void;
  length: LengthBand; onLength: (band: LengthBand) => void;
  tags: [string, number][]; picked: string[]; onTag: (tag: string) => void;
  processing: boolean; onProcessing: (on: boolean) => void;
};

export function LibraryFilters(p: Props) {
  const categoryRadio = useRadioGroup(p.categories.map((c) => c.id), p.category, p.onCategory);
  const lengthRadio = useRadioGroup(BANDS, p.length, p.onLength);
  return (
    <aside className="panel lib-side" aria-label="거르기">
      <section className="lib-group">
        <h2 className="section-label">범위</h2>
        <div className="seg wrap" role="radiogroup" aria-label="대분류">
          {p.categories.map((c) => <button key={c.id} type="button" className={c.id === p.category ? 'on' : undefined} {...categoryRadio(c.id)}><span className="ell">{c.name}</span></button>)}
        </div>
        <div className="stack g1">
          {p.projects.map((project) => (
            <Check key={project.id} checked={p.checked.has(project.id)} onChange={(on) => p.onProject(project.id, on)} count={p.projectCounts.get(project.id) ?? 0}>
              <span className="ell">{project.title}</span>
            </Check>
          ))}
        </div>
      </section>
      {p.uploaders.length > 0 && (
        <section className="lib-group">
          <h2 className="section-label">올린 사람</h2>
          <div className="stack g1">
            {p.uploaders.map(([by, count]) => <Check key={by} checked={!p.hidden.has(by)} onChange={(on) => p.onUploader(by, on)} count={count}><Person by={by} /></Check>)}
          </div>
        </section>
      )}
      <section className="lib-group">
        <h2 className="section-label">씬 길이</h2>
        <div className="seg wrap" role="radiogroup" aria-label="씬 길이">
          {BANDS.map((band) => <button key={band} type="button" className={band === p.length ? 'on' : undefined} {...lengthRadio(band)}>{LENGTHS[band].label}</button>)}
        </div>
      </section>
      {p.tags.length > 0 && (
        <section className="lib-group">
          <h2 className="section-label">태그</h2>
          <div className="chips">
            {p.tags.map(([tag, count]) => (
              <button key={tag} type="button" className={p.picked.includes(tag) ? 'chip on' : 'chip'} aria-pressed={p.picked.includes(tag)} onClick={() => p.onTag(tag)}>
                <span className="ell">{tag}</span><span className="n">{count}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="lib-group last"><Switch checked={p.processing} onChange={p.onProcessing} label="처리 중 소스도 보기" /></section>
    </aside>
  );
}
