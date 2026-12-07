import type { Category, Project } from '../api';
import { SortAscIcon, SortDescIcon } from '../icons';
import { CategoryPicker } from '../screens/category-picker';
import { useRadioGroup } from '../screens/radio';
import { Check, Person, Switch } from '../ui/controls';
import { LENGTHS, type LengthBand } from './data';
import { DEFAULT_SORT_DIR, LIBRARY_SORTS, UPLOADED_WITHIN, type LibraryOrder, type LibrarySort, type SortDir, type UploadedWithin } from './model';

const BANDS = Object.keys(LENGTHS) as LengthBand[];
const WITHINS = Object.keys(UPLOADED_WITHIN) as UploadedWithin[];
const SORTS = Object.keys(LIBRARY_SORTS) as LibrarySort[];
const FLIP_LABELS: Record<SortDir, string> = { desc: '내림차순, 오름차순으로 바꾸기', asc: '오름차순, 내림차순으로 바꾸기' };
type Props = {
  categories: Category[]; allProjects: Project[]; category: string; onCategory: (id: string) => void;
  projects: Project[]; checked: Set<string>; onProject: (id: string, on: boolean) => void; projectCounts: Map<string, number>;
  uploaders: [string, number][]; hidden: Set<string>; onUploader: (by: string, on: boolean) => void;
  length: LengthBand; onLength: (band: LengthBand) => void;
  tags: [string, number][]; picked: string[]; onTag: (tag: string) => void;
  processing: boolean; onProcessing: (on: boolean) => void;
  within: UploadedWithin; onWithin: (within: UploadedWithin) => void;
  unpickedOnly: boolean | null; onUnpickedOnly: (on: boolean) => void;
};

export function SortControl({ order, onOrder }: { order: LibraryOrder; onOrder: (order: LibraryOrder) => void }) {
  const flip = () => onOrder({ sort: order.sort, dir: order.dir === 'asc' ? 'desc' : 'asc' });
  const sortRadio = useRadioGroup(SORTS, order.sort, (sort) => (sort === order.sort ? flip() : onOrder({ sort, dir: DEFAULT_SORT_DIR[sort] })));
  return (
    <div className="lib-sort">
      <div className="seg" role="radiogroup" aria-label="정렬">
        {SORTS.map((sort) => <button key={sort} type="button" className={sort === order.sort ? 'on' : undefined} {...sortRadio(sort)}>{LIBRARY_SORTS[sort]}</button>)}
      </div>
      <button type="button" className="ibtn" aria-label={FLIP_LABELS[order.dir]} title={FLIP_LABELS[order.dir]} onClick={flip}>
        {order.dir === 'asc' ? <SortAscIcon /> : <SortDescIcon />}
      </button>
    </div>
  );
}

export function LibraryFilters(p: Props) {
  const lengthRadio = useRadioGroup(BANDS, p.length, p.onLength);
  const withinRadio = useRadioGroup(WITHINS, p.within, p.onWithin);
  return (
    <aside className="panel lib-side" aria-label="거르기">
      <section className="lib-group">
        <h2 className="section-label">범위</h2>
        <CategoryPicker categories={p.categories} projects={p.allProjects} value={p.category} onChange={p.onCategory} />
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
        <h2 className="section-label">올린 날</h2>
        <div className="seg wrap" role="radiogroup" aria-label="올린 날">
          {WITHINS.map((within) => <button key={within} type="button" className={within === p.within ? 'on' : undefined} {...withinRadio(within)}>{UPLOADED_WITHIN[within]}</button>)}
        </div>
      </section>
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
      <section className="lib-group last">
        {p.unpickedOnly !== null && <Switch checked={p.unpickedOnly} onChange={p.onUnpickedOnly} label="안 담은 것만" />}
        <Switch checked={p.processing} onChange={p.onProcessing} label="처리 중 소스도 보기" />
      </section>
    </aside>
  );
}
