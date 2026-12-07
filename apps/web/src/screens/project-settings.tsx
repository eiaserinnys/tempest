import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type EditRate } from '../api';
import type { DocView, Rational } from '../doc/types';
import { useAsync } from '../hooks';
import { InfoIcon, SettingsIcon, WarnIcon } from '../icons';
import { Modal } from '../ui/modal';
import { LoadError } from './projects';
import { useRadioGroup } from './radio';

const MISMATCH = '출력과 프레임이 맞지 않아 원본 프레임이 가끔 겹치거나 빠질 수 있어요';
const IRREVERSIBLE = '바꾸면 지난 편집을 되돌릴 수 없어요. 위치는 가장 가까운 프레임으로 옮겨져요';
const RELOADED = '편집 단위가 이미 바뀌어 새로 불러왔어요';
const FAILED = '편집 단위를 바꾸지 못했어요';
const RATE_LABEL = '편집 단위';
const OUT_LABEL = '출력 fps';

type Choice = { key: string; rate: Rational; fps: EditRate | null };
const STANDARD: Choice[] = [
  { key: '50', rate: { num: 50, den: 1 }, fps: 50 },
  { key: '59.94', rate: { num: 60000, den: 1001 }, fps: 59.94 },
  { key: '60', rate: { num: 60, den: 1 }, fps: 60 },
];

const label = (rate: Rational) => String(Math.round((rate.num / rate.den) * 100) / 100);
const value = (rate: Rational) => rate.num / rate.den;
const same = (a: Rational, b: Rational) => a.num * b.den === b.num * a.den;
const multipleOf = (rate: Rational, out: Rational) => (rate.num * out.den) % (rate.den * out.num) === 0;

function choicesFor(current: Rational): Choice[] {
  if (STANDARD.some((choice) => same(choice.rate, current))) return STANDARD;
  return [...STANDARD, { key: label(current), rate: current, fps: null }].sort((a, b) => value(a.rate) - value(b.rate));
}

export function ProjectSettingsButton({ projectId, onChanged }: { projectId: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className="ibtn" aria-label="프로젝트 설정" title="프로젝트 설정" onClick={() => setOpen(true)}><SettingsIcon /></button>
      {open && <Modal label="프로젝트 설정" onClose={close}><ProjectSettings projectId={projectId} onClose={close} onChanged={() => { close(); onChanged(); }} /></Modal>}
    </>
  );
}

function ProjectSettings({ projectId, onClose, onChanged }: { projectId: string; onClose: () => void; onChanged: () => void }) {
  const { state, reload, retry } = useAsync(() => api.doc(projectId), [projectId]);
  const [reloaded, setReloaded] = useState(false);
  return (
    <>
      <h2 className="modal-head">프로젝트 설정</h2>
      {state.status === 'ready'
        ? <EditRateForm key={state.value.version} view={state.value} projectId={projectId} reloaded={reloaded} onClose={onClose} onChanged={onChanged} onStale={() => { setReloaded(true); reload(); }} />
        : (
          <>
            {state.status === 'loading'
              ? (
                <>
                  <div className="set-row" aria-busy="true"><span className="section-label">{RATE_LABEL}</span><span className="skeleton set-bone" /></div>
                  <div className="set-row" aria-busy="true"><span className="section-label">{OUT_LABEL}</span><span className="skeleton-text"><span className="skeleton line short" /></span></div>
                </>
              )
              : <LoadError message="프로젝트 설정을 불러오지 못했어요" onRetry={retry} />}
            <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>닫기</button></div>
          </>
        )}
    </>
  );
}

type FormProps = { view: DocView; projectId: string; reloaded: boolean; onClose: () => void; onChanged: () => void; onStale: () => void };

function EditRateForm({ view, projectId, reloaded, onClose, onChanged, onStale }: FormProps) {
  const { fps: current, out_fps: out } = view.doc.sequence;
  const choices = choicesFor(current);
  const [picked, setPicked] = useState(label(current));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const radio = useRadioGroup(choices.map((choice) => choice.key), picked, setPicked);
  const group = useRef<HTMLSpanElement>(null);
  useEffect(() => { group.current?.querySelector<HTMLElement>('[aria-checked=true]')?.focus(); }, []);
  const choice = choices.find((item) => item.key === picked)!;
  const changed = !same(choice.rate, current);
  const save = async () => {
    if (!choice.fps) return;
    setBusy(true);
    setFailed(false);
    try {
      await api.setEditRate(projectId, { fps: choice.fps, base_version: view.version });
      onChanged();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.body.reload) { onStale(); return; }
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <>
      <div className="set-row">
        <span className="section-label">{RATE_LABEL}</span>
        <span ref={group} className="seg wrap" role="radiogroup" aria-label={RATE_LABEL}>
          {choices.map((item) => <button key={item.key} type="button" className={item.key === picked ? 'on' : undefined} disabled={busy} {...radio(item.key)}>{item.key}</button>)}
        </span>
      </div>
      <div className="set-row">
        <span className="section-label">{OUT_LABEL}</span>
        <span>{label(out)}</span>
      </div>
      {!multipleOf(choice.rate, out) && <div className="row g3 set-note"><WarnIcon /><span className="grow">{MISMATCH}</span></div>}
      {reloaded && !changed && <div className="row g3"><InfoIcon /><span className="grow">{RELOADED}</span></div>}
      {changed && <div className="banner warn"><WarnIcon /><span className="grow">{IRREVERSIBLE}</span></div>}
      {failed && <div className="load-error" role="alert"><WarnIcon /><span className="grow selectable">{FAILED}</span></div>}
      <div className="modal-foot">
        {changed
          ? <><button type="button" className="btn" disabled={busy} onClick={onClose}>취소</button><button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>바꾸기</button></>
          : <button type="button" className="btn" onClick={onClose}>닫기</button>}
      </div>
    </>
  );
}
