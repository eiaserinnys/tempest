import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { sceneOrStripThumb } from '../library/scene-tile';

type Props = {
  scenes: Scene[]; views: MediaViews | undefined; duration: number; frameSec: number; time: number; selected: string | null;
  onSeek: (seconds: number) => void; onMove: (left: Scene, right: Scene, seconds: number) => void; disabled: boolean;
};
const MIN_PX = 72;

export function BoundaryStrip({ scenes, views, duration, frameSec, time, selected, onSeek, onMove, disabled }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ index: number; at: number } | null>(null);
  const total = Math.max(duration, scenes.length ? sec(scenes[scenes.length - 1].out_t) : 0) || 1;
  const pct = (seconds: number) => `${(seconds / total) * 100}%`;
  const toTime = (clientX: number) => {
    const box = strip.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * total / frameSec) * frameSec;
  };
  const clamp = (index: number, at: number) => Math.min(sec(scenes[index + 1].out_t) - frameSec, Math.max(sec(scenes[index].in_t) + frameSec, at));
  const joined = (index: number) => index + 1 < scenes.length && Math.abs(sec(scenes[index].out_t) - sec(scenes[index + 1].in_t)) < frameSec / 2;
  const down = (index: number) => (event: PointerEvent<HTMLElement>) => {
    if (disabled) return;
    event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); setDrag({ index, at: sec(scenes[index].out_t) });
  };
  const move = (event: PointerEvent) => { if (drag) setDrag({ ...drag, at: clamp(drag.index, toTime(event.clientX)) }); };
  const up = () => {
    if (!drag) return;
    const { index, at } = drag; setDrag(null);
    if (Math.abs(at - sec(scenes[index].out_t)) >= frameSec / 2) onMove(scenes[index], scenes[index + 1], at);
  };
  const key = (index: number) => (event: KeyboardEvent) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!step || disabled) return;
    event.preventDefault(); event.stopPropagation();
    onMove(scenes[index], scenes[index + 1], clamp(index, sec(scenes[index].out_t) + step * frameSec * (event.shiftKey ? 10 : 1)));
  };
  return (
    <div className="bstrip-scroll">
      <div ref={strip} className="bstrip" style={{ width: `max(100%, ${scenes.length * MIN_PX}px)` }} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)} onClick={(e) => { if (!drag) onSeek(toTime(e.clientX)); }}>
        {scenes.map((scene, index) => {
          const thumb = sceneOrStripThumb(views, scene);
          const left = sec(scene.in_t); const right = drag && drag.index === index ? drag.at : sec(scene.out_t);
          const start = drag && drag.index === index - 1 ? drag.at : left;
          return (
            <div key={scene.id} className={scene.id === selected ? 'bscene on' : 'bscene'} style={{ left: pct(start), width: pct(right - start) }}>
              {thumb && <img src={thumb} alt="" draggable={false} />}
              <span className="bnum">{index + 1}</span>
              <span className="blabel ell">{scene.label ?? ''}</span>
            </div>
          );
        })}
        {scenes.map((scene, index) => joined(index) && (
          <span
            key={`h-${scene.id}`} role="slider" tabIndex={disabled ? -1 : 0} aria-label={`씬 ${index + 1}, ${index + 2} 경계`}
            aria-valuemin={0} aria-valuemax={Math.round(total / frameSec)} aria-valuenow={Math.round((drag?.index === index ? drag.at : sec(scene.out_t)) / frameSec)}
            className={drag?.index === index ? 'bhandle drag' : 'bhandle'} style={{ left: pct(drag?.index === index ? drag.at : sec(scene.out_t)) }}
            onPointerDown={down(index)} onKeyDown={key(index)} onClick={(e) => e.stopPropagation()}
          />
        ))}
        <i className="bplayhead" style={{ left: pct(time) }} />
      </div>
    </div>
  );
}
