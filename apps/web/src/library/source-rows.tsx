import type { ReactNode } from 'react';
import type { Media } from '../api';
import { clock, probeOf } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { followLink, sourcePath } from '../router';
import { RetryIcon } from '../icons';
import { Person } from '../ui/controls';
import { sourceFacts } from '../format';
import type { Use } from './data';
import { progressLabel, type JobProgress } from './jobs';
import { isProcessing } from './model';
import { SceneTile, TileSkeleton } from './scene-tile';

type Props = {
  sources: Media[]; scenes: Map<string, Scene[]>; views: Map<string, MediaViews>; jobs: Map<string, JobProgress>; detecting: ReadonlySet<string>; uses: Map<string, Use[]>; selected: string | null; onPick: (scene: Scene) => void;
  onReprocess: ((media: Media) => void) | null; ensureThumbs: (mediaId: string) => void; likable: boolean;
  action: ((media: Media) => ReactNode) | null; onActionPress: (media: Media) => void;
};

export function SourceRows({ sources, scenes, views, jobs, detecting, uses, selected, onPick, onReprocess, ensureThumbs, likable, action, onActionPress }: Props) {
  return (
    <div className="src-rows">
      {sources.map((media) => {
        const list = scenes.get(media.id) ?? [];
        const probe = probeOf(media.probe); const job = jobs.get(media.id);
        const facts = sourceFacts(media.kind, probe);
        const busy = isProcessing(media);
        const finding = media.status === 'ready' && list.length === 0 && detecting.has(media.id);
        const settled = !busy && !finding && media.status !== 'failed';
        return (
          <section key={media.id} className="src-row" aria-label={media.name}>
            <div className="src-head">
              <a className="src-name ell" href={sourcePath(media.id)} onClick={followLink} title={media.name}>{media.name}</a>
              <Person by={media.uploaded_by} />
              {probe && <span className="meta selectable">{clock(probe.duration, 0)}{facts.resolution && <><span className="sep" aria-hidden="true" />{facts.resolution}</>}{facts.fps && <><span className="sep" aria-hidden="true" />{facts.fps}</>}</span>}
              {busy && <span className="badge warn"><span className="dot" />처리 중</span>}
              {busy && job && <span className="meta ell">{progressLabel(job)}</span>}
              {media.status === 'failed' && <span className="badge err"><span className="dot" />처리 실패</span>}
              {media.status === 'failed' && onReprocess && <button type="button" className="btn" onClick={() => onReprocess(media)}><RetryIcon />다시 처리</button>}
              {finding && <span className="badge warn"><span className="dot" />씬 찾는 중</span>}
              {settled && <span className="badge">씬 {list.length}</span>}
              {action && <span className="src-pick" onClickCapture={() => onActionPress(media)}>{action(media)}</span>}
            </div>
            <div className="src-strip">
              {list.map((scene) => <SceneTile key={scene.id} scene={scene} views={views.get(media.id)} ensureThumbs={ensureThumbs} likable={likable} selected={scene.id === selected} used={uses.has(scene.id) ? '씀' : null} onPick={() => onPick(scene)} />)}
              {(busy || finding) && list.length === 0 && [0, 1, 2, 3].map((n) => <TileSkeleton key={n} />)}
              {settled && list.length === 0 && <span className="meta strip-note">씬이 없어요</span>}
              {media.status === 'failed' && <span className="meta strip-note err-text">이 파일을 처리하지 못했어요</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
