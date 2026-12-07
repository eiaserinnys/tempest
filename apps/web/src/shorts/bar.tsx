import { useRef } from 'react';
import type { Me } from '../api';
import type { EditDoc } from '../doc/types';
import { CheckIcon, RedoIcon, SparkIcon, UndoIcon, VideoIcon } from '../icons';
import type { KindView } from '../kinds';
import { personName } from '../people';
import { useRadioGroup } from '../screens/radio';
import { rateLabel } from '../screens/rates';
import { UndoConfirm } from '../timeline/menus';
import { NoticeBar } from '../ui/controls';
import type { ShortsState, ShortsStore } from './store';
import { countDraft, draftSentence } from './summary';

const HOLD = ['open', 'held'] as const;

export function ShortsBar({ me, store, state, doc, kind }: { me: Me; store: ShortsStore; state: ShortsState; doc: EditDoc; kind: KindView }) {
  const director = me.role === 'director';
  const canEdit = me.role !== 'worker';
  const holdRadio = useRadioGroup(HOLD, state.hold ? 'held' : 'open', (next) => void store.setHold(next === 'held'));
  const pending = state.pendingUndo && state.pendingUndo.batchId !== state.agent?.batch.batch_id ? state.pendingUndo : null;
  return (
    <>
      <div className="ed-bar">
        <h1 className="ed-title ell">{doc.project.title}</h1>
        <span className="badge kind-badge"><span className="kind-dot" style={{ background: kind.color }} /><span className="ell">{kind.label}</span><span className="sep" aria-hidden="true" />{doc.sequence.w}×{doc.sequence.h}<span className="sep" aria-hidden="true" />{rateLabel(doc.sequence.out_fps)}</span>
        <span className="sp" />
        <span className="meta saved" aria-live="polite">{state.saving ? '저장 중' : <><CheckIcon />판 {state.version}</>}</span>
        {director && (
          <span className="hold row">
            <span className="meta">{state.hold ? '에이전트 변경은 거절해요' : '에이전트 쓰기'}</span>
            <span className="seg" role="radiogroup" aria-label="에이전트 쓰기">
              <button type="button" className={!state.hold ? 'on' : undefined} {...holdRadio('open')}>열림</button>
              <button type="button" className={state.hold ? 'on' : undefined} {...holdRadio('held')}>보류</button>
            </span>
          </span>
        )}
        {canEdit && <button type="button" className="ibtn" aria-label="되돌리기" title="되돌리기 (Ctrl+Z)" disabled={!state.mine} onClick={() => void store.undoMine()}><UndoIcon /></button>}
        {canEdit && <button type="button" className="ibtn" aria-label="다시 하기" title="다시 하기 (Ctrl+Shift+Z)" onClick={() => void store.redo()}><RedoIcon /></button>}
        {pending && <UndoConfirm overwrites={pending.overwrites} onConfirm={() => void store.undo(pending.batchId, true)} onCancel={store.cancelUndo} />}
      </div>
      <NoticeBar notice={state.notice} onClose={store.dismiss} />
    </>
  );
}

function ago(at: string) {
  const minutes = Math.round((Date.now() - Date.parse(at)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  return minutes < 60 * 24 ? `${Math.round(minutes / 60)}시간 전` : `${Math.round(minutes / 60 / 24)}일 전`;
}

type AgentProps = { store: ShortsStore; state: ShortsState; doc: EditDoc; changedOnly: boolean; onChangedOnly: (on: boolean) => void; onRender: () => void; canEdit: boolean };

export function AgentBar({ store, state, doc, changedOnly, onChangedOnly, onRender, canEdit }: AgentProps) {
  const undoButton = useRef<HTMLButtonElement>(null);
  const agent = state.agent!;
  const { batch } = agent;
  const confirm = state.pendingUndo?.batchId === batch.batch_id ? state.pendingUndo : null;
  const close = () => { store.cancelUndo(); undoButton.current?.focus(); };
  return (
    <section className="agent-bar" aria-label="에이전트 초안">
      <span className="av agent" aria-hidden="true">{personName(batch.by).slice(0, 1).toUpperCase()}</span>
      <div className="grow stack g1">
        <strong className="selectable">{draftSentence(batch.by, batch.version, countDraft(doc, agent.added))}</strong>
        <span className="meta">{ago(batch.at)}{agent.fixCount > 0 && <><span className="sep" aria-hidden="true" />디렉터가 그 뒤 {agent.fixCount}번 고침 (판 {agent.lastFix})</>}</span>
      </div>
      <div className="agent-acts">
        <button type="button" className={changedOnly ? 'btn on' : 'btn'} aria-pressed={changedOnly} onClick={() => onChangedOnly(!changedOnly)}><SparkIcon />바뀐 곳만 보기</button>
        {canEdit && <button ref={undoButton} type="button" className="btn" onClick={() => void store.undo(batch.batch_id)}><UndoIcon />판 {batch.version} 묶음 되돌리기</button>}
        {canEdit && <button type="button" className="btn lg primary" onClick={onRender}><VideoIcon />확정하고 렌더</button>}
      </div>
      {confirm && <UndoConfirm overwrites={confirm.overwrites} onConfirm={() => void store.undo(batch.batch_id, true)} onCancel={close} />}
    </section>
  );
}
