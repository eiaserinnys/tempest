import { clock } from '../doc/time';
import { DownloadIcon, WarnIcon } from '../icons';
import { Check } from '../ui/controls';
import type { Plan, TrackInfo } from './model';

type Props = {
  plan: Plan | null; pending: boolean; tracks: TrackInfo[]; exclude: Set<string>; blocked: number | null; busy: boolean; canEdit: boolean;
  onExclude: (name: string, excluded: boolean) => void; onImport: () => void;
};

const BLANK = '\u00a0';

export function ImportSide({ plan, pending, tracks, exclude, blocked, busy, canEdit, onExclude, onImport }: Props) {
  const cuts = plan?.cuts ?? 0;
  const rows = [
    { k: '컷', v: plan && `${plan.cuts}개`, meta: plan && `영상 트랙 ${plan.videoTracks}`, cuts: plan?.cuts },
    { k: '소리', v: plan && `${plan.audioClips}개`, meta: plan && `소리 트랙 ${plan.audioTracks}` },
    { k: '길이', v: plan && clock(plan.seconds, 2), meta: plan && `${plan.frames}프레임` },
  ];
  return (
    <aside className="panel imp-side" aria-label="가져올 것">
      <div className="pane-head"><span className="panel-title">가져올 것</span></div>
      {!plan && pending ? (
        <div className="stack">{[0, 1, 2].map((n) => <span key={n} className="skeleton line" />)}</div>
      ) : (
        <div className="stack g1">
          {rows.map((row) => <div key={row.k} className="mrow"><span className="k">{row.k}</span><span className="v" data-cuts={row.cuts}>{row.v ?? BLANK}<span className="meta">{row.meta ?? BLANK}</span></span></div>)}
        </div>
      )}
      {tracks.length > 0 && (
        <div className="stack g1">
          <span className="section-label">가져올 트랙</span>
          {tracks.map((track) => (
            <Check key={track.name} checked={!exclude.has(track.name)} count={track.clips} onChange={(on) => onExclude(track.name, !on)}>{track.name}</Check>
          ))}
        </div>
      )}
      <div className="stack imp-foot">
        {blocked !== null && blocked > 0 && <span className="meta row why"><WarnIcon />정할 파일 {blocked}개가 남았어요</span>}
        <span className="meta">새 판으로 들어가요<span className="sep" aria-hidden="true" />되돌릴 수 있어요</span>
        {canEdit && (
          <button type="button" className="btn lg primary imp-go" disabled={!plan || blocked !== 0 || cuts + (plan?.audioClips ?? 0) === 0 || busy} onClick={onImport}>
            <DownloadIcon />{plan ? `컷 ${cuts}개 가져오기` : '컷 가져오기'}
          </button>
        )}
      </div>
    </aside>
  );
}
