import type { MouseEvent } from 'react';
import { clock } from '../doc/time';
import { MergeIcon, RedoIcon, SplitIcon, UndoIcon } from '../icons';
import { Kbd } from '../ui/controls';

type Props = {
  range: [number, number] | null; boundaryAt: number | null; editable: boolean;
  saving: boolean; canUndo: boolean; canRedo: boolean; splitting: boolean; canSplit: boolean; canMerge: boolean;
  onNudge: (frames: number) => void; onUndo: () => void; onRedo: () => void; onToggleSplitting: () => void; onSplit: () => void; onMerge: () => void;
};

export function BoundaryBar({ range, boundaryAt, editable, saving, canUndo, canRedo, splitting, canSplit, canMerge, onNudge, onUndo, onRedo, onToggleSplitting, onSplit, onMerge }: Props) {
  const nudge = (direction: number) => (event: MouseEvent) => { if (boundaryAt !== null) onNudge(direction * (event.shiftKey ? 10 : 1)); };
  const off = (enabled: boolean) => (enabled ? undefined : true);
  return (
    <div className="bbar">
      <span className="section-label">씬 경계</span>
      {range && <span className="meta">{clock(range[0], 2)} – {clock(range[1], 2)}</span>}
      <span className="sp" />
      {editable && (
        <>
          <span className={saving ? 'meta bsaving' : 'meta bsaving idle'} role="status">저장 중</span>
          <span className="stepper">
            <button type="button" className="ibtn sm" aria-label="경계 1프레임 앞으로" title="경계 1프레임 앞으로 (Shift 10프레임)" aria-disabled={off(boundaryAt !== null)} onClick={nudge(-1)}><span className="meta">-1f</span></button>
            <span className="step-v">{boundaryAt === null ? '–' : clock(boundaryAt, 2)}</span>
            <button type="button" className="ibtn sm" aria-label="경계 1프레임 뒤로" title="경계 1프레임 뒤로 (Shift 10프레임)" aria-disabled={off(boundaryAt !== null)} onClick={nudge(1)}><span className="meta">+1f</span></button>
          </span>
          <button type="button" className="ibtn" aria-label="되돌리기" title="되돌리기 (Ctrl+Z)" aria-disabled={off(canUndo)} onClick={onUndo}><UndoIcon /></button>
          <button type="button" className="ibtn" aria-label="다시 실행" title="다시 실행 (Ctrl+Shift+Z)" aria-disabled={off(canRedo)} onClick={onRedo}><RedoIcon /></button>
          <button type="button" className={splitting ? 'btn on' : 'btn'} aria-pressed={splitting} title="씬 경계를 누른 자리에서 나눠요 (Shift+클릭)" onClick={onToggleSplitting}><SplitIcon />클릭 나누기</button>
          <button type="button" className="btn" aria-disabled={off(canSplit)} onClick={() => { if (canSplit) onSplit(); }}><SplitIcon />여기서 나누기<Kbd>S</Kbd></button>
          <button type="button" className="btn" aria-disabled={off(canMerge)} onClick={() => { if (canMerge) onMerge(); }}><MergeIcon />앞 씬과 합치기<Kbd>M</Kbd></button>
        </>
      )}
    </div>
  );
}
