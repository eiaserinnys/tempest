import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Category, type Project, type ProjectKind } from '../api';
import { kindView } from '../kinds';
import { CategoryPicker } from './category-picker';
import { useRadioGroup } from './radio';

export type Draft = { title: string; categoryId: string; kind: string };
type Props = { categories: Category[]; projects: Project[]; kinds: ProjectKind[]; draft: Draft; onDraft: (draft: Draft) => void; onCreated: () => Promise<void>; onClose: (keepDraft: boolean) => void };

export function NewProjectPop({ categories, projects, kinds, draft, onDraft, onCreated, onClose }: Props) {
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const pop = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const edit = (change: Partial<Draft>) => onDraft({ ...draft, ...change });
  const kindRadio = useRadioGroup(kinds.map((kind) => kind.id), draft.kind, (kind) => edit({ kind }));
  useEffect(() => {
    name.current?.focus();
    const outside = (event: PointerEvent) => { if (!pop.current?.contains(event.target as Node)) onClose(true); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [onClose]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft.title.trim()) { name.current?.focus(); return; }
    setState('saving');
    try {
      await api.createProject({ category_id: draft.categoryId, kind: draft.kind, title: draft.title.trim() });
      await onCreated();
      onClose(false);
    } catch { setState('failed'); }
  };
  return (
    <div ref={pop} className="pop new-project" role="dialog" aria-label="새 프로젝트" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(false); } }}>
      <form className="stack g3" onSubmit={submit}>
        <input ref={name} className="input lg" aria-label="프로젝트 이름" placeholder="프로젝트 이름" value={draft.title} onChange={(event) => edit({ title: event.target.value })} />
        <div className="menu-head">
          <span className="meta">대분류</span>
          <CategoryPicker categories={categories} projects={projects} value={draft.categoryId} onChange={(categoryId) => edit({ categoryId })} />
        </div>
        <div className="stack g1" role="radiogroup" aria-label="종류">
          {kinds.map(({ id: key }) => {
            const info = kindView(kinds, key);
            return (
              <button key={key} type="button" aria-label={info.label} className={key === draft.kind ? 'menu-item on' : 'menu-item'} {...kindRadio(key)}>
                <span className={key === draft.kind ? 'radio on' : 'radio'} aria-hidden="true" />
                <span className="kind-dot" style={{ background: info.color }} />
                <span className="grow stack g1">
                  <strong>{info.label}</strong>
                  <span className="meta">{info.frame}<span className="sep" aria-hidden="true" />{info.rate}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="row pop-foot">
          {state === 'failed' && <span className="meta err-text selectable">만들지 못했어요</span>}
          <span className="sp" />
          <button type="submit" className="btn primary" disabled={state === 'saving'}>만들기</button>
        </div>
      </form>
    </div>
  );
}
