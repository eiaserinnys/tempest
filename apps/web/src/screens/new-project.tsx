import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Category, type ProjectKind } from '../api';
import { KIND_ORDER, KINDS } from '../kinds';
import { useRadioGroup } from './radio';

export type Draft = { title: string; categoryId: string; kind: ProjectKind };
type Props = { categories: Category[]; draft: Draft; onDraft: (draft: Draft) => void; onCreated: () => Promise<void>; onClose: (keepDraft: boolean) => void };

export function NewProjectPop({ categories, draft, onDraft, onCreated, onClose }: Props) {
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const pop = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const edit = (change: Partial<Draft>) => onDraft({ ...draft, ...change });
  const categoryRadio = useRadioGroup(categories.map((c) => c.id), draft.categoryId, (categoryId) => edit({ categoryId }));
  const kindRadio = useRadioGroup(KIND_ORDER, draft.kind, (kind) => edit({ kind }));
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
          <div className="seg wrap" role="radiogroup" aria-label="대분류">
            {categories.map((category) => (
              <button key={category.id} type="button" className={category.id === draft.categoryId ? 'on' : undefined} {...categoryRadio(category.id)}>
                <span className="ell">{category.name}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="stack g1" role="radiogroup" aria-label="종류">
          {KIND_ORDER.map((key) => {
            const info = KINDS[key];
            return (
              <button key={key} type="button" aria-label={info.label} className={key === draft.kind ? 'menu-item on' : 'menu-item'} {...kindRadio(key)}>
                <span className="kind-dot" style={{ background: info.color }} />
                <span className="grow stack g1">
                  <strong>{info.label}</strong>
                  <span className="meta">{info.frame}{info.rate && <><span className="sep" aria-hidden="true" />{info.rate}</>}</span>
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
