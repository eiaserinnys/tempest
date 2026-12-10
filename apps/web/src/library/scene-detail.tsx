import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Media } from '../api';
import { clock, fpsOf, lengthLabel, probeOf, proxyOf, sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { sourceFacts } from '../format';
import { CloseIcon, PauseGlyph, PencilIcon, PlayGlyph, PlusIcon, VideoIcon } from '../icons';
import { followLink, sourcePath } from '../router';
import { InlineEdit, useRestoringFocus } from '../screens/inline-edit';
import { usePlayerSound } from '../source/sound';
import { Person, SoundButton } from '../ui/controls';
import { sceneClip, sceneThumb, type Use } from './data';
import { SceneTile } from './scene-tile';

type Props = {
  scene: Scene | null; media: Media | undefined; views: Map<string, MediaViews>; uses: Use[]; neighbors: Scene[]; canEdit: boolean; pick: ReactNode;
  onPick: (scene: Scene) => void; ensureThumbs: (mediaId: string) => void; onEdit: (scene: Scene, args: Record<string, unknown>) => Promise<void>;
};

export function ClipPlayer({ url, poster, length, fps, action }: { url: string | null; poster?: string | null; length: number; fps: number | null; action?: ReactNode }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const { muted, choose, play } = usePlayerSound(video);
  const [time, setTime] = useState(0);
  useEffect(() => { setPlaying(false); setTime(0); }, [url]);
  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) play(); else v.pause(); };
  return (
    <div className="clip-player">
      <div className="clip-stage">
        {url ? <video ref={video} src={url} poster={poster ?? undefined} muted={muted} playsInline preload="auto" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} />
          : poster ? <img src={poster} alt="" /> : <span className="thumb-blank"><VideoIcon large /></span>}
        {url && <SoundButton muted={muted} onChange={choose} />}
      </div>
      <div className="clip-bar">
        <button type="button" className="ibtn" disabled={!url} aria-label={playing ? '멈춤' : '재생'} title={playing ? '멈춤' : '재생'} onClick={toggle}>{playing ? <PauseGlyph /> : <PlayGlyph />}</button>
        <span>{clock(time)}</span>
        <span className="meta">/ {lengthLabel(length)}{fps && <><span className="sep" aria-hidden="true" />{Math.round(length * fps)}프레임</>}</span>
        <span className="sp" />
        <div className="bar clip-prog"><i style={{ width: `${length ? Math.min(100, (time / length) * 100) : 0}%` }} /></div>
        {action}
      </div>
    </div>
  );
}

export function SceneDetail({ scene, media, views, uses, neighbors, canEdit, pick, onPick, ensureThumbs, onEdit }: Props) {
  const [editing, setEditing] = useState<'label' | 'tag' | null>(null);
  const rename = useRestoringFocus(editing === 'label');
  if (!scene) return <aside className="panel lib-detail empty-detail" aria-label="씬"><span className="thumb-blank big"><VideoIcon large /></span><span className="meta">씬을 고르면 여기서 재생해요</span></aside>;
  const length = sec(scene.out_t) - sec(scene.in_t);
  const fps = fpsOf(probeOf(media?.probe ?? null), proxyOf(media?.proxy ?? null));
  const facts = sourceFacts(media?.kind ?? '', probeOf(media?.probe ?? null));
  return (
    <aside className="panel lib-detail" aria-label="씬">
      <ClipPlayer url={sceneClip(views, scene)} poster={sceneThumb(views, scene)} length={length} fps={fps ? fps.num / fps.den : null} />
      <div className="detail-title">
        {editing === 'label'
          ? <InlineEdit label="씬 라벨" initial={scene.label ?? ''} onSave={(label) => onEdit(scene, { label })} onDone={() => setEditing(null)} />
          : <h2 className="panel-title ell selectable">{scene.label ?? '라벨 없음'}</h2>}
        {canEdit && editing !== 'label' && <button ref={rename} type="button" className="ibtn" aria-label="라벨 고치기" title="라벨 고치기" onClick={() => setEditing('label')}><PencilIcon /></button>}
      </div>
      <div className="chips">
        {scene.tags.map((tag) => (
          <span key={tag} className="chip"><span className="ell">{tag}</span>
            {canEdit && <button type="button" className="chip-x" aria-label={`${tag} 태그 빼기`} onClick={() => void onEdit(scene, { tags: scene.tags.filter((t) => t !== tag) })}><CloseIcon /></button>}
          </span>
        ))}
        {canEdit && (editing === 'tag'
          ? <InlineEdit label="새 태그" initial="" onSave={(tag) => onEdit(scene, { tags: [...new Set([...scene.tags, tag])] })} onDone={() => setEditing(null)} />
          : <button type="button" className="chip add" onClick={() => setEditing('tag')}><PlusIcon />태그</button>)}
      </div>
      <dl className="facts">
        <dt className="src-label">소스</dt><dd className="stack g1 src-detail"><span className="ell selectable">{media?.name}</span>{(facts.resolution || facts.fps) && <span className="meta selectable">{facts.resolution}{facts.fps && <><span className="sep" aria-hidden="true" />{facts.fps}</>}</span>}</dd>
        <dt>구간</dt><dd className="selectable">{clock(sec(scene.in_t), 2)} – {clock(sec(scene.out_t), 2)}</dd>
        {media && <><dt>올린 사람</dt><dd><Person by={media.uploaded_by} /></dd></>}
        {uses.length > 0 && <><dt>쓴 곳</dt><dd className="stack g1">{uses.map((use, i) => <span key={i} className="ell">{use.title}{use.from > 0 && <><span className="sep" aria-hidden="true" />비트 {use.from}–{use.to}</>}</span>)}</dd></>}
      </dl>
      <div className="detail-actions">
        <a className="btn" href={sourcePath(scene.media, scene.id)} onClick={followLink}><VideoIcon />원본에서 보기</a>
        {pick}
      </div>
      {neighbors.length > 1 && (
        <section className="stack">
          <h3 className="section-label">앞뒤 씬</h3>
          <div className="near">{neighbors.map((n) => <SceneTile key={n.id} scene={n} views={views.get(n.media)} ensureThumbs={ensureThumbs} likable={canEdit} compact selected={n.id === scene.id} onPick={() => onPick(n)} />)}</div>
        </section>
      )}
    </aside>
  );
}
