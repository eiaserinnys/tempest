import { useState } from 'react';
import { clock, lengthLabel, sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { PencilIcon, TagIcon, VideoIcon } from '../icons';
import { sceneOrStripThumb } from '../library/scene-tile';
import { InlineEdit, useRestoringFocus } from '../screens/inline-edit';

type Props = { scenes: Scene[]; views: MediaViews | undefined; selected: string | null; canEdit: boolean; onPick: (scene: Scene) => void; onLabel: (scene: Scene, label: string | null, tags: string[]) => void };

function Row({ scene, index, views, selected, canEdit, onPick, onLabel }: Omit<Props, 'scenes' | 'selected'> & { scene: Scene; index: number; selected: boolean }) {
  const [editing, setEditing] = useState<'label' | 'tags' | null>(null);
  const pencil = useRestoringFocus(editing !== null);
  const thumb = sceneOrStripThumb(views, scene);
  const length = sec(scene.out_t) - sec(scene.in_t);
  return (
    <li className={selected ? 'srow on' : 'srow'}>
      <span className="snum meta">{index + 1}</span>
      <button type="button" className="sthumb" aria-label={`씬 ${index + 1} ${scene.label ?? ''}`} aria-current={selected || undefined} onClick={() => onPick(scene)}>
        {thumb ? <img src={thumb} alt="" draggable={false} /> : <span className="thumb-blank"><VideoIcon /></span>}
      </button>
      <div className="stack g1 grow">
        {editing === 'label' && <InlineEdit label="씬 라벨" initial={scene.label ?? ''} onSave={async (label) => onLabel(scene, label, scene.tags)} onDone={() => setEditing(null)} />}
        {editing === 'tags' && <InlineEdit label="태그, 쉼표로 나눔" initial={scene.tags.join(', ')} onSave={async (text) => onLabel(scene, scene.label, [...new Set(text.split(',').map((t) => t.trim()).filter(Boolean))])} onDone={() => setEditing(null)} />}
        {editing === null && (
          <div className="row">
            <span className={scene.label ? 'slabel' : 'slabel dim'}>{scene.label ?? '라벨 없음'}</span>
            {canEdit && <button ref={pencil} type="button" className="ibtn sm" aria-label={`씬 ${index + 1} 라벨 고치기`} title="라벨 고치기" onClick={() => setEditing('label')}><PencilIcon /></button>}
          </div>
        )}
        {editing === null && (scene.tags.length > 0 || (canEdit && selected)) && (
          <div className="chips">
            {scene.tags.map((tag) => <span key={tag} className="chip sm"><span className="ell">{tag}</span></span>)}
            {canEdit && selected && <button type="button" className="chip sm add" onClick={() => setEditing('tags')}><TagIcon />태그</button>}
          </div>
        )}
      </div>
      <span className="stack g1 send meta"><span>{lengthLabel(length)}</span><span>{clock(sec(scene.in_t), 2)}</span></span>
    </li>
  );
}

export function SceneList(props: Props) {
  return <ol className="slist">{props.scenes.map((scene, index) => <Row key={scene.id} {...props} scene={scene} index={index} selected={scene.id === props.selected} />)}</ol>;
}
