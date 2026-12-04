import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Category, type ProjectKind } from '../api';
import { KIND_ORDER, KINDS } from '../kinds';

type Props = { categories: Category[]; initialCategory: string; onCreated: () => Promise<void>; onClose: () => void };

export function NewProjectPop({ categories, initialCategory, onCreated, onClose }: Props) {
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState(initialCategory);
  const [kind, setKind] = useState<ProjectKind>('trailer');
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const pop = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => {
    name.current?.focus();
    const outside = (event: PointerEvent) => { if (!pop.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [onClose]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) { name.current?.focus(); return; }
    setState('saving');
    try {
      await api.createProject({ category_id: categoryId, kind, title: title.trim() });
      await onCreated();
      onClose();
    } catch { setState('failed'); }
  };
  return (
    <div ref={pop} className="pop new-project" role="dialog" aria-label="새 프로젝트" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <form className="stack g3" onSubmit={submit}>
        <input ref={name} className="input lg" aria-label="프로젝트 이름" placeholder="프로젝트 이름" value={title} onChange={(event) => setTitle(event.target.value)} />
        <div className="menu-head">
          <span className="meta">대분류</span>
          <div className="seg wrap" role="radiogroup" aria-label="대분류">
            {categories.map((category) => (
              <button key={category.id} type="button" role="radio" aria-checked={category.id === categoryId} className={category.id === categoryId ? 'on' : undefined} onClick={() => setCategoryId(category.id)}>
                <span className="ell">{category.name}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="stack g1" role="radiogroup" aria-label="종류">
          {KIND_ORDER.map((key) => {
            const info = KINDS[key];
            return (
              <button key={key} type="button" role="radio" aria-checked={key === kind} aria-label={info.label} className={key === kind ? 'menu-item on' : 'menu-item'} onClick={() => setKind(key)}>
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
