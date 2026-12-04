import { clock } from '../doc/time';
import { DownloadIcon, WarnIcon } from '../icons';
import { Check } from '../ui/controls';
import type { Plan, TrackInfo } from './model';

type Props = {
  plan: Plan | null; tracks: TrackInfo[]; exclude: Set<string>; blocked: number | null; busy: boolean; canEdit: boolean;
  onExclude: (name: string, excluded: boolean) => void; onImport: () => void;
};

export function ImportSide({ plan, tracks, exclude, blocked, busy, canEdit, onExclude, onImport }: Props) {
  const cuts = plan?.cuts ?? 0;
  return (
    <aside className="panel imp-side" aria-label="가져올 것">
      <div className="pane-head"><span className="panel-title">가져올 것</span></div>
      {plan ? (
        <div className="stack g1">
          <div className="mrow"><span className="k">컷</span><span className="v" data-cuts={plan.cuts}>{plan.cuts}개<span className="meta">영상 트랙 {plan.videoTracks}</span></span></div>
          <div className="mrow"><span className="k">소리</span><span className="v">{plan.audioClips}개<span className="meta">소리 트랙 {plan.audioTracks}</span></span></div>
          <div className="mrow"><span className="k">길이</span><span className="v">{clock(plan.seconds, 2)}<span className="meta">{plan.frames}프레임</span></span></div>
        </div>
      ) : (
        <div className="stack">{[0, 1, 2].map((n) => <span key={n} className="skeleton line" />)}</div>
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
            <DownloadIcon />컷 {cuts}개 가져오기
          </button>
        )}
      </div>
    </aside>
  );
}
