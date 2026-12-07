import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type ProjectKind, type ProjectKindDraft } from '../api';
import type { Rational } from '../doc/types';
import { PlusIcon, TrashIcon, WarnIcon } from '../icons';
import { Modal } from '../ui/modal';
import { Picker } from '../ui/picker';
import { halfRate, rateChoices, rateLabel, sameRate } from './rates';
import './kind-editor.css';

const TITLE = '프로젝트 종류';
const NEW_RATE: Rational = { num: 60000, den: 1001 };

type Row = { key: string; id?: string; name: string; w: string; h: string; fps: Rational; out: Rational; saved: Rational; projects: number; untouched?: boolean };

const toRow = ({ id, name, sequence, projects }: ProjectKind): Row => ({ key: id, id, name, w: String(sequence.w), h: String(sequence.h), fps: sequence.fps, out: sequence.out_fps, saved: sequence.fps, projects });
const toDraft = (row: Row): ProjectKindDraft => ({ id: row.id, name: row.name.trim(), sequence: { w: Number(row.w), h: Number(row.h), fps: row.fps, out_fps: row.out } });
const sideFits = (text: string) => /^\d+$/.test(text) && Number(text) >= 128 && Number(text) <= 7680 && Number(text) % 2 === 0;

function outChoices({ fps, out }: Row) {
  const offered = [fps, halfRate(fps)];
  return offered.some((rate) => sameRate(rate, out)) ? offered : [...offered, out];
}

function outFor(row: Row, fps: Rational) {
  return sameRate(row.out, halfRate(row.fps)) ? halfRate(fps) : fps;
}

type Props = { kinds: ProjectKind[]; onSaved: () => Promise<void>; onClose: () => void };

export function KindEditor({ kinds, onSaved, onClose }: Props) {
  const [rows, setRows] = useState(() => kinds.map(toRow));
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const [focusAt, setFocusAt] = useState<number | null>(null);
  const added = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const save = useRef<HTMLButtonElement>(null);
  const failure = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state !== 'failed') return;
    failure.current!.scrollIntoView({ block: 'nearest' });
    save.current!.focus({ preventScroll: true });
  }, [state]);
  useEffect(() => {
    if (focusAt === null) return;
    form.current!.querySelectorAll<HTMLInputElement>('.kind-name > input')[focusAt].focus();
    setFocusAt(null);
  }, [focusAt]);

  const names = rows.map((row) => row.name.trim());
  const repeated = (at: number) => names[at] !== '' && names.indexOf(names[at]) !== names.lastIndexOf(names[at]);
  const missing = (at: number) => names[at] === '' && !rows[at].untouched;
  const problem = rows.some((_, at) => repeated(at)) ? '이름이 겹쳐요'
    : rows.some((_, at) => missing(at)) ? '이름을 적어 주세요'
      : rows.some((row) => !sideFits(row.w) || !sideFits(row.h)) ? '크기는 128~7680 사이 짝수예요' : null;
  const changed = JSON.stringify(rows.map(toDraft)) !== JSON.stringify(kinds.map((kind) => toDraft(toRow(kind))));
  const saving = state === 'saving';
  const savable = changed && !problem && names.every(Boolean);
  const busy = saving || undefined;

  const update = (next: Row[]) => { if (!saving) { setRows(next); setState('idle'); } };
  const edit = (at: number, change: Partial<Row>) => update(rows.map((row, index) => (index === at ? { ...row, ...change } : row)));
  const add = () => {
    if (saving) return;
    added.current += 1;
    update([...rows, { key: `new-${added.current}`, name: '', w: '1920', h: '1080', fps: NEW_RATE, out: NEW_RATE, saved: NEW_RATE, projects: 0, untouched: true }]);
    setFocusAt(rows.length);
  };
  const remove = (at: number) => {
    if (saving) return;
    update(rows.filter((_, index) => index !== at));
    setFocusAt(Math.max(0, at - 1));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!savable || saving) return;
    setState('saving');
    try {
      await api.saveProjectKinds(rows.map(toDraft));
      await onSaved();
      onClose();
    } catch { setState('failed'); }
  };

  const side = (at: number, key: 'w' | 'h', label: string) => (
    <label className={`kind-field kind-${key}`}>
      <span className="section-label">{label}</span>
      <input className={sideFits(rows[at][key]) ? 'input' : 'input invalid'} aria-label={label} aria-invalid={!sideFits(rows[at][key]) || undefined}
        inputMode="numeric" maxLength={4} value={rows[at][key]} readOnly={saving} onChange={(event) => edit(at, { [key]: event.target.value })} />
    </label>
  );
  const rate = (kind: 'fps' | 'out', label: string, value: Rational, rates: Rational[], onPick: (rate: Rational) => void) => (
    <div className={`kind-field kind-${kind}`}>
      <span className="section-label" aria-hidden="true">{label}</span>
      <Picker listLabel={label} buttonLabel={`${label} ${rateLabel(value)}`} icon={null} value={rateLabel(value)}
        options={rates.map((item) => ({ id: rateLabel(item), content: <span className="grow">{rateLabel(item)}</span> }))} floatAbove={foot}
        onChange={(id) => onPick(rates.find((item) => rateLabel(item) === id)!)} />
    </div>
  );

  return (
    <Modal label={TITLE} onClose={onClose} wide keepOnOutside={changed}>
      <h2 className="modal-head">{TITLE}</h2>
      <form ref={form} className="kind-form" onSubmit={submit}>
        <div className="kind-head section-label" aria-hidden="true"><span>이름</span><span>가로</span><span>세로</span><span>편집 프레임</span><span>출력 프레임</span></div>
        {rows.map((row, at) => (
          <div key={row.key} className="kind-row" role="group" aria-label={names[at] || '새 종류'}>
            <label className="kind-field kind-name">
              <span className="section-label">이름</span>
              <input className={repeated(at) || missing(at) ? 'input invalid' : 'input'} aria-label="이름" aria-invalid={repeated(at) || missing(at) || undefined}
                maxLength={20} value={row.name} readOnly={saving} onChange={(event) => edit(at, { name: event.target.value, untouched: false })} />
            </label>
            {side(at, 'w', '가로')}
            {side(at, 'h', '세로')}
            {rate('fps', '편집 프레임', row.fps, rateChoices(row.saved).map((choice) => choice.rate), (fps) => edit(at, { fps, out: outFor(row, fps) }))}
            {rate('out', '출력 프레임', row.out, outChoices(row), (out) => edit(at, { out }))}
            <span className="kind-uses meta">{row.projects > 0 && `프로젝트 ${row.projects}`}</span>
            <button type="button" className="ibtn kind-remove" aria-label="지우기" title="지우기" disabled={row.projects > 0 || rows.length === 1} aria-disabled={busy} onClick={() => remove(at)}><TrashIcon /></button>
          </div>
        ))}
        <div className="row g3 kind-add">
          <button type="button" className="btn" aria-disabled={busy} onClick={add}><PlusIcon />종류 추가</button>
          <span className="meta err-text" role="status">{problem}</span>
        </div>
        {state === 'failed' && <div ref={failure} className="load-error" role="alert"><WarnIcon /><span className="grow selectable">저장하지 못했어요</span></div>}
        <div ref={foot} className="modal-foot">
          <button type="button" className="btn" aria-disabled={busy} onClick={() => { if (!saving) onClose(); }}>취소</button>
          <button ref={save} type="submit" className="btn primary" disabled={!savable} aria-disabled={busy}>저장</button>
        </div>
      </form>
    </Modal>
  );
}
