import { api, type PremiereExportSummary } from '../api';
import { formatBytes } from '../format';
import { useAsync } from '../hooks';
import { ExportIcon } from '../icons';
import { Announce, ConfirmPop, useConfirmPop, type ConfirmPopControl } from '../ui/confirm-pop';
import { useState } from 'react';

const LABEL = 'Premiere로 보내기';

function startDownload(url: string) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.src = url;
  document.body.append(frame);
}

function Summary({ summary }: { summary: PremiereExportSummary }) {
  const problem = summary.blocked.some((item) => item.reason === 'forbidden') ? '볼 수 없는 원본이 있어 받을 수 없어요'
    : summary.blocked.length > 0 ? '아직 준비되지 않은 원본이 있어요' : summary.empty ? '보낼 컷이 없어요' : null;
  return (
    <>
      <p><strong>원본 {summary.sources}개<span className="sep" aria-hidden="true" />{formatBytes(summary.size)}<span className="sep" aria-hidden="true" />슬레이트 {summary.slates}장</strong></p>
      {problem && <p role="alert">{problem}</p>}
    </>
  );
}

function PremiereDialog({ projectId, pop, onStart }: { projectId: string; pop: ConfirmPopControl; onStart: () => void }) {
  const { state, retry } = useAsync(() => api.premiereExport(projectId), [projectId]);
  const ready = state.status === 'ready' ? state.value : null;
  const receivable = ready !== null && !ready.empty && ready.blocked.length === 0;
  const start = () => { startDownload(api.premiereExportUrl(projectId)); pop.close(); onStart(); };
  return (
    <ConfirmPop control={pop} label={LABEL} focusKey={state.status}
      action={state.status === 'error'
        ? <button type="button" className="btn primary" onClick={retry}>다시 시도</button>
        : <button type="button" className="btn primary" disabled={!receivable} onClick={start}>받기</button>}>
      {state.status === 'error' ? <p role="alert">내보내기 정보를 불러오지 못했어요</p> : ready ? <Summary summary={ready} /> : <span className="skeleton line" />}
    </ConfirmPop>
  );
}

export function PremiereExport({ projectId }: { projectId: string }) {
  const pop = useConfirmPop();
  const [started, setStarted] = useState(false);
  return (
    <>
      <button ref={pop.opener} type="button" className="btn pe-button" aria-haspopup="dialog" aria-expanded={pop.open} aria-label={LABEL}
        onClick={() => { setStarted(false); pop.setOpen(!pop.open); }}>
        <ExportIcon /><span className="hdr-label">{LABEL}</span>
      </button>
      <Announce text={started && 'Premiere용 묶음 내려받기를 시작했어요'} />
      {pop.open && <PremiereDialog projectId={projectId} pop={pop} onStart={() => setStarted(true)} />}
    </>
  );
}
