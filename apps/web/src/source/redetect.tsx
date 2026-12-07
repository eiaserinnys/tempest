import { useEffect, useRef, useState } from 'react';
import type { DetectMode } from '../api';
import { RetryIcon } from '../icons';
import { TimelineMenu } from '../timeline/menus';

const MODES: Record<DetectMode, { label: string; confirm: string }> = {
  adaptive: { label: '장면 전환으로 다시 나누기', confirm: '그래도 찾기' },
  lull: { label: '소강 구간으로 다시 나누기', confirm: '그래도 찾기' },
  single: { label: '통 1씬으로 합치기', confirm: '그래도 합치기' },
};

export type DetectState = { mode: DetectMode; edited: number } | 'running' | null;

export function Redetect({ state, onRun, onCancel }: { state: DetectState; onRun: (mode: DetectMode, force: boolean) => void; onCancel: () => void }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const badge = useRef<HTMLSpanElement>(null);
  const shown = useRef(state);
  const asked = useRef(false);
  useEffect(() => {
    if (shown.current === state) return;
    shown.current = state;
    if (!asked.current || document.activeElement !== document.body) return;
    if (state === null) opener.current?.focus();
    if (state === 'running') badge.current?.focus();
  }, [state]);
  if (state === 'running') return <span ref={badge} tabIndex={-1} className="badge warn"><span className="dot" />씬 찾는 중</span>;
  if (state) return <DetectAsk edited={state.edited} confirm={MODES[state.mode].confirm} onConfirm={() => onRun(state.mode, true)} onCancel={onCancel} />;
  const close = () => { setAnchor(null); opener.current?.focus(); };
  return (
    <span className="anchor">
      <button ref={opener} type="button" className="btn" aria-haspopup="menu" aria-expanded={anchor !== null} onClick={(event) => setAnchor(event.currentTarget)}><RetryIcon />씬 다시 찾기</button>
      {anchor && (
        <TimelineMenu label="다시 나누는 방식" anchor={anchor} within="window" onClose={close}
          entries={(Object.keys(MODES) as DetectMode[]).map((mode) => ({ label: MODES[mode].label, icon: null, onPick: () => { asked.current = true; close(); onRun(mode, false); } }))} />
      )}
    </span>
  );
}

function DetectAsk({ edited, confirm, onConfirm, onCancel }: { edited: number; confirm: string; onConfirm: () => void; onCancel: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  return (
    <span className="ask row" role="group" aria-label="씬 다시 찾기 확인" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } }}>
      <span className="meta">{edited > 0 ? `고친 씬 ${edited}개가 바뀌어요` : '현재 씬 구성이 바뀌어요'}</span>
      <button type="button" className="btn" onClick={onConfirm}>{confirm}</button>
      <button ref={cancel} type="button" className="btn ghost" onClick={onCancel}>취소</button>
    </span>
  );
}
