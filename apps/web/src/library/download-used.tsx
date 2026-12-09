import { useState } from 'react';
import { api, type UsedMedia } from '../api';
import { formatBytes } from '../format';
import { useAsync } from '../hooks';
import { DownloadIcon, SpinIcon } from '../icons';
import { Announce, ConfirmPop, useConfirmPop } from '../ui/confirm-pop';

const BETWEEN_MS = 1500;

async function downloadInTurn(files: UsedMedia[], onStarted: (count: number) => void) {
  for (const [index, file] of files.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, BETWEEN_MS));
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = file.url;
    document.body.append(frame);
    onStarted(index + 1);
  }
}

export function DownloadUsed({ projectId }: { projectId: string }) {
  const { state, reload, retry } = useAsync(() => api.usedMedia(projectId), [projectId]);
  const pop = useConfirmPop();
  const [progress, setProgress] = useState<{ started: number; total: number } | null>(null);
  const [finished, setFinished] = useState(0);
  const files = state.status === 'ready' ? state.value : [];

  const toggle = () => {
    if (progress) return;
    if (!pop.open) reload();
    pop.setOpen(!pop.open);
  };
  const start = async () => {
    pop.close();
    setProgress({ started: 0, total: files.length });
    await downloadInTurn(files, (started) => setProgress({ started, total: files.length }));
    setProgress(null);
    setFinished(files.length);
  };

  return (
    <>
      <button ref={pop.opener} type="button" className="btn" aria-haspopup="dialog" aria-expanded={pop.open} aria-disabled={progress !== null}
        aria-label={progress ? `사용한 원본 내려받기, 내려받는 중 ${progress.started}/${progress.total}` : undefined}
        disabled={state.status === 'loading' || (state.status === 'ready' && files.length === 0)} onClick={toggle}>
        {progress ? <SpinIcon /> : <DownloadIcon />}사용한 원본 내려받기
      </button>
      <Announce text={progress ? `원본 ${progress.started}/${progress.total} 내려받는 중` : finished > 0 && `원본 ${finished}개 내려받기를 모두 시작했어요`} />
      {pop.open && (
        <ConfirmPop control={pop} label="사용한 원본 내려받기" focusKey={state.status}
          action={state.status === 'error'
            ? <button type="button" className="btn primary" onClick={retry}>다시 시도</button>
            : <button type="button" className="btn primary" disabled={files.length === 0} onClick={() => void start()}>내려받기</button>}>
          {state.status === 'error'
            ? <p role="alert">원본 목록을 불러오지 못했어요</p>
            : state.status === 'loading' ? <span className="skeleton line" /> : <>
              <p><strong>원본 {files.length}개<span className="sep" aria-hidden="true" />{formatBytes(files.reduce((sum, file) => sum + file.size, 0))}</strong></p>
              <p className="meta">브라우저가 여러 파일 내려받기를 물으면 허용해 주세요</p>
            </>}
        </ConfirmPop>
      )}
    </>
  );
}
