import { useRef, type MouseEvent } from 'react';
import type { LibraryItem } from '../api';
import { useLikedScenes } from '../doc/likes';
import { sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { HeartIcon, PlusIcon, SearchIcon, WarnIcon } from '../icons';
import { sceneLength } from '../library/data';
import { followLink, libraryPath } from '../router';
import { useRadioGroup } from '../screens/radio';
import { FileSkeleton, FileTile } from './file-tile';
import type { Piece } from './ops';

export type BinSort = 'recent' | 'name';
const SORTS = ['recent', 'name'] as const;
const NO_SCENES: Scene[] = [];
type Filter = { text: string; sort: BinSort; fit: number | null; likedOnly: boolean };

export const sceneFits = (scene: Scene, fit: number | null) => fit === null || sceneLength(scene) >= fit * 0.8;

export function binFiles(files: LibraryItem[], scenes: Scene[], f: Filter) {
  const needle = f.text.trim().toLowerCase();
  const byMedia = new Map<string, Scene[]>();
  for (const scene of scenes) byMedia.set(scene.media, [...(byMedia.get(scene.media) ?? []), scene]);
  const list = files.filter((file) => {
    const own = byMedia.get(file.id) ?? [];
    return (!needle || file.name.toLowerCase().includes(needle) || own.some((s) => (s.label ?? '').toLowerCase().includes(needle) || s.tags.some((t) => t.toLowerCase().includes(needle))))
      && (f.fit === null || own.some((s) => sceneFits(s, f.fit)))
      && (!f.likedOnly || own.some((s) => s.liked));
  });
  return f.sort === 'name' ? list.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })) : list.sort((a, b) => b.added_at - a.added_at);
}

export const fileScenes = (scenes: Scene[], media: string) => scenes.filter((s) => s.media === media).sort((a, b) => sec(a.in_t) - sec(b.in_t));

type Props = {
  files: LibraryItem[] | null; scenes: Scene[] | null; failed: boolean; onRetry: () => void; views: Map<string, MediaViews>; used: Map<string, number>;
  text: string; onText: (text: string) => void; sort: BinSort; onSort: (sort: BinSort) => void; picked: string | null; onPick: (media: string) => void;
  likedOnly: boolean; onLikedOnly: (likedOnly: boolean) => void; categoryId: string; projectId: string; fit: number | null; onClearFit: () => void; canEdit: boolean; onDrag?: (piece: Piece | null) => void;
};

export function FileDrawer(p: Props) {
  const search = useRef<HTMLInputElement>(null);
  const sortRadio = useRadioGroup(SORTS, p.sort, p.onSort);
  const ready = p.files !== null && p.scenes !== null;
  const scenes = useLikedScenes(p.scenes ?? NO_SCENES);
  const list = ready ? binFiles(p.files!, scenes, { text: p.text, sort: p.sort, fit: p.fit, likedOnly: p.likedOnly }) : [];
  const counts = new Map<string, number>();
  for (const scene of p.scenes ?? []) counts.set(scene.media, (counts.get(scene.media) ?? 0) + 1);
  const pickLink = libraryPath({ scope: p.categoryId, to: p.projectId });
  const retry = (_event: MouseEvent) => { search.current?.focus(); p.onRetry(); };
  const filtered = p.text.trim() !== '' || p.fit !== null || p.likedOnly;
  return (
    <aside className="panel drawer" aria-label="파일 서랍">
      <div className="drawer-head">
        <span className="section-label">프로젝트 라이브러리</span>
        {ready && <span className="meta">{p.files!.length}</span>}
        <span className="sp" />
        <a className="btn sm" href={pickLink} onClick={followLink}><PlusIcon />담기</a>
      </div>
      <label className="input search">
        <SearchIcon />
        <input ref={search} type="search" aria-label="파일 찾기" placeholder="파일 찾기" value={p.text} onChange={(e) => p.onText(e.target.value)} />
      </label>
      <div className="drawer-meta">
        <span className="seg" role="radiogroup" aria-label="정렬">
          <button type="button" className={p.sort === 'recent' ? 'on' : undefined} {...sortRadio('recent')}>최근 담은 순</button>
          <button type="button" className={p.sort === 'name' ? 'on' : undefined} {...sortRadio('name')}>이름순</button>
        </span>
        <button type="button" className={p.likedOnly ? 'chip like-chip on' : 'chip like-chip'} aria-pressed={p.likedOnly} onClick={() => p.onLikedOnly(!p.likedOnly)}><HeartIcon />좋아요</button>
        {p.fit !== null && <button type="button" className="chip on" onClick={p.onClearFit}>{p.fit.toFixed(1)}초 칸에 맞춤 ×</button>}
      </div>
      <div className="drawer-grid">
        {p.failed && <div className="pv-feedback" role="alert"><span className="badge"><WarnIcon />파일을 불러오지 못했어요</span><button type="button" className="btn" onClick={retry}>다시 시도</button></div>}
        {!ready && !p.failed && [0, 1, 2, 3].map((n) => <FileSkeleton key={n} />)}
        {ready && p.files!.length === 0 && (
          <div className="drawer-empty"><span className="meta">아직 담은 파일이 없어요</span><a className="btn" href={pickLink} onClick={followLink}>라이브러리에서 담기</a></div>
        )}
        {ready && p.files!.length > 0 && list.length === 0 && <span className="meta drawer-empty">{filtered ? '맞는 파일이 없어요' : ''}</span>}
        {list.map((file) => <FileTile key={file.id} file={file} views={p.views.get(file.id)} scenes={counts.get(file.id) ?? 0} used={p.used.get(file.id) ?? 0} selected={file.id === p.picked} canDrag={p.canEdit} onPick={() => p.onPick(file.id)} onDrag={p.onDrag} />)}
      </div>
    </aside>
  );
}
