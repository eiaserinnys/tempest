import type { ReactNode } from 'react';
import type { Media } from '../api';
import { probeOf } from '../doc/time';
import type { Probe } from '../doc/types';
import { progressLabel, progressPercent, type JobProgress } from '../library/jobs';
import { extension, formatBytes, formatLeft, formatRate, sourceFacts } from '../format';
import { CheckIcon, CloseIcon, PauseIcon, PlayIcon, RetryIcon, VideoIcon } from '../icons';
import { Person } from '../ui/controls';
import type { UploadError, UploadView } from '../upload/uploader';

const ERRORS: Record<UploadError, string> = {
  network: '조각을 올리지 못했어요',
  mismatch: '올리는 동안 파일이 바뀌었어요',
  server: '서버가 받지 않았어요',
};

type Actions = { pause: (key: string) => void; retry: (key: string) => void; remove: (key: string) => void };

function Sep() {
  return <span className="sep" aria-hidden="true" />;
}

function FileCell({ name, size, by, kind, probe }: { name: string; size: number; by?: string; kind?: string; probe?: Probe | null }) {
  const ext = extension(name);
  const facts = sourceFacts(kind ?? '', probe ?? null);
  return (
    <>
      <div className="fico"><VideoIcon large /></div>
      <div className="stack g1 up-name">
        <span className="name ell selectable" title={name}>{name}</span>
        <span className="row"><span className="meta ell selectable">{formatBytes(size)}{ext && <><Sep />{ext}</>}{facts.resolution && <><Sep />{facts.resolution}</>}{facts.fps && <><Sep />{facts.fps}</>}</span>{by && <Person by={by} />}</span>
      </div>
    </>
  );
}

function Done({ menu }: { menu?: ReactNode }) {
  return (
    <>
      <div className="prog"><div className="bar"><i className="ok" style={{ width: '100%' }} /></div></div>
      <div className="up-rate"><span className="badge ok"><CheckIcon />올림</span></div>
      <div className="acts">{menu}</div>
    </>
  );
}

const SETTLED: Partial<Record<Media['status'], { label: string; tone: 'warn' | 'ok' | 'err' }>> = {
  transcoding: { label: '처리 중', tone: 'warn' }, ready: { label: '준비됨', tone: 'ok' }, failed: { label: '처리 실패', tone: 'err' },
};

export function MediaRow({ media, job, note, onReprocess, showUploader, menu }: { showUploader?: boolean; media: Media; job: JobProgress | undefined; note: string | null; onReprocess: (() => void) | null; menu: ReactNode }) {
  const settled = SETTLED[media.status];
  if (!settled) return <div className="up-row" data-media={media.id}><FileCell name={media.name} size={media.size} by={showUploader ? media.uploaded_by : undefined} kind={media.kind} probe={probeOf(media.probe)} /><Done menu={menu} /></div>;
  return (
    <div className="up-row" data-media={media.id}>
      <FileCell name={media.name} size={media.size} by={showUploader ? media.uploaded_by : undefined} kind={media.kind} probe={probeOf(media.probe)} />
      <div className="prog">
        {settled.tone === 'ok' && <div className="bar"><i className="ok" style={{ width: '100%' }} /></div>}
        {settled.tone === 'warn' && <><div className="bar"><i className="warn" style={{ width: `${job ? progressPercent(job) : 0}%` }} /></div>{job && <div className="meta">{progressLabel(job)}</div>}</>}
        {note && <div className="meta">{note}</div>}
      </div>
      <div className="up-rate"><span className={`badge ${settled.tone}`}>{settled.tone === 'ok' ? <CheckIcon /> : <span className="dot" />}{settled.label}</span></div>
      <div className="acts">{media.status === 'failed' && onReprocess && <button type="button" className="ibtn" aria-label="다시 처리" title="다시 처리" onClick={onReprocess}><RetryIcon /></button>}{menu}</div>
    </div>
  );
}

export function UploadRow({ item, actions, menu }: { item: UploadView; actions: Actions; menu: ReactNode }) {
  const percent = item.size ? Math.floor((item.sentBytes / item.size) * 100) : 0;
  const skipped = item.size ? (item.skippedBytes / item.size) * 100 : 0;
  const parts = item.partCount > 0 ? `조각 ${item.doneParts} / ${item.partCount}` : null;
  const icon = (label: string, onClick: () => void, Glyph: typeof CloseIcon) => (
    <button type="button" className="ibtn" aria-label={label} title={label} onClick={onClick}><Glyph /></button>
  );
  const remove = icon(item.state === 'stalled' ? '지우기' : '취소', () => actions.remove(item.key), CloseIcon);
  const held = item.state === 'paused' || item.state === 'stalled';

  if (item.state === 'done') return <div className="up-row" data-media={item.mediaId ?? undefined}><FileCell name={item.name} size={item.size} /><Done menu={menu} /></div>;
  return (
    <div className={held ? 'up-row paused' : 'up-row'}>
      <FileCell name={item.name} size={item.size} />
      <div className="prog">
        <div className="bar">
          {item.state === 'queued' ? null
            : held ? <i className="ghost" style={{ width: `${percent}%` }} />
            : item.state === 'failed' ? <i className="err" style={{ width: `${percent}%` }} />
            : <>
              {skipped > 0 && <i className="skip" style={{ width: `${skipped}%` }} />}
              <i style={{ left: `${skipped}%`, width: `${Math.max(0, percent - skipped)}%` }} />
            </>}
        </div>
        <div className="meta">
          {item.state === 'queued' && '차례 기다리는 중'}
          {item.state === 'uploading' && (parts ? <>{percent}%<Sep />{parts}{item.skippedParts > 0 && <><Sep />{item.skippedParts}개 건너뜀</>}</> : '준비 중')}
          {item.state === 'verifying' && '확인 중'}
          {held && <>{percent}%에서 멈춤{parts && <><Sep />{parts} 올림</>}</>}
          {item.state === 'failed' && item.error && <span className="err-text selectable">{ERRORS[item.error]}</span>}
        </div>
      </div>
      <div className="up-rate">
        {item.state === 'queued' && <span className="meta">대기</span>}
        {item.state === 'uploading' && item.bytesPerSecond > 0 && (
          <div className="stack g1">
            <span>{formatRate(item.bytesPerSecond)}</span>
            <span className="meta">{formatLeft(item.size - item.sentBytes, item.bytesPerSecond)}</span>
          </div>
        )}
        {held && <span className="badge warn"><span className="dot" />멈춤</span>}
        {item.state === 'failed' && <span className="badge err"><span className="dot" />실패</span>}
      </div>
      <div className="acts">
        {item.state === 'uploading' && icon('멈춤', () => actions.pause(item.key), PauseIcon)}
        {item.state === 'paused' && icon('이어 올리기', () => actions.retry(item.key), PlayIcon)}
        {item.state === 'failed' && icon('다시 시도', () => actions.retry(item.key), RetryIcon)}
        {item.state !== 'verifying' && remove}
      </div>
    </div>
  );
}
