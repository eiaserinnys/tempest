import { api, type PremiereExportSummary, type PremiereMode } from '../api';
import { formatBytes } from '../format';
import { useAsync } from '../hooks';
import { ExportIcon } from '../icons';
import { Announce, ConfirmPop, useConfirmPop, type ConfirmPopControl } from '../ui/confirm-pop';
import { useState } from 'react';
import { useRadioGroup } from './radio';

const LABEL = 'Premiere로 보내기';

type Phase = 'idle' | 'started' | 'failed';

function startDownload(url: string, onFailed: () => void) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.addEventListener('load', () => { frame.remove(); onFailed(); });
  frame.src = url;
  document.body.append(frame);
}

const MODES: readonly PremiereMode[] = ['full', 'trimmed', 'xml'];
const MODE_LABEL: Record<PremiereMode, string> = { full: '전체', trimmed: '쓴 부분만', xml: 'XML만' };
const modeSize = (mode: PremiereMode, summary: PremiereExportSummary) => mode === 'full' ? formatBytes(summary.size) : mode === 'trimmed' ? `약 ${formatBytes(summary.trimmed_size)}` : null;

function Summary({ summary, mode, onMode }: { summary: PremiereExportSummary; mode: PremiereMode; onMode: (next: PremiereMode) => void }) {
  const radio = useRadioGroup(MODES, mode, onMode);
  const problem = summary.blocked.some((item) => item.reason === 'forbidden') ? '볼 수 없는 원본이 있어 받을 수 없어요'
    : summary.blocked.length > 0 ? '아직 준비되지 않은 원본이 있어요' : summary.empty ? '보낼 컷이 없어요' : null;
  return (
    <>
      <div className="stack g1" role="radiogroup" aria-label="받을 꼴">
        {MODES.map((key) => (
          <button key={key} type="button" className={key === mode ? 'menu-item on' : 'menu-item'} {...radio(key)}>
            <span className={key === mode ? 'radio on' : 'radio'} aria-hidden="true" />
            <strong className="grow">{MODE_LABEL[key]}</strong>
            {modeSize(key, summary) && <span className="meta">{modeSize(key, summary)}</span>}
          </button>
        ))}
      </div>
      {problem && <p role="alert">{problem}</p>}
    </>
  );
}

function PremiereDialog({ projectId, pop, failed, onStart, onFailed }: { projectId: string; pop: ConfirmPopControl; failed: boolean; onStart: () => void; onFailed: () => void }) {
  const { state, retry } = useAsync(() => api.premiereExport(projectId), [projectId]);
  const [mode, setMode] = useState<PremiereMode>('full');
  const ready = state.status === 'ready' ? state.value : null;
  const receivable = ready !== null && !ready.empty && ready.blocked.length === 0;
  const start = () => { startDownload(api.premiereExportUrl(projectId, mode), onFailed); pop.close(); onStart(); };
  const again = failed || state.status === 'error';
  return (
    <ConfirmPop control={pop} label={LABEL} focusKey={`${state.status}${failed}`}
      action={again
        ? <button type="button" className="btn primary" onClick={failed ? start : retry}>다시 시도</button>
        : <button type="button" className="btn primary" disabled={!receivable} onClick={start}>받기</button>}>
      {failed ? <p role="alert">내려받기에 실패했어요</p>
        : state.status === 'error' ? <p role="alert">내보내기 정보를 불러오지 못했어요</p>
          : ready ? <Summary summary={ready} mode={mode} onMode={setMode} /> : <div className="stack g1 mode-skel" aria-hidden="true">{MODES.map((key) => <span key={key} className="skeleton" />)}</div>}
    </ConfirmPop>
  );
}

export function PremiereExport({ projectId }: { projectId: string }) {
  const pop = useConfirmPop();
  const [phase, setPhase] = useState<Phase>('idle');
  return (
    <>
      <button ref={pop.opener} type="button" className="btn pe-button" aria-haspopup="dialog" aria-expanded={pop.open} aria-label={LABEL} title={LABEL}
        onClick={() => { setPhase('idle'); pop.setOpen(!pop.open); }}>
        <ExportIcon /><span className="hdr-label">{LABEL}</span>
      </button>
      <Announce text={phase === 'started' && 'Premiere용 묶음 내려받기를 시작했어요'} />
      {pop.open && <PremiereDialog projectId={projectId} pop={pop} failed={phase === 'failed'}
        onStart={() => setPhase('started')} onFailed={() => { setPhase('failed'); pop.setOpen(true); }} />}
    </>
  );
}
