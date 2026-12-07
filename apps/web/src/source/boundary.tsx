import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { sec } from '../doc/time';
import type { MediaViews, Scene } from '../doc/types';
import { sceneOrStripThumb } from '../library/scene-tile';

type Props = {
  scenes: Scene[]; views: MediaViews | undefined; duration: number; frameSec: number; time: number; selected: string | null;
  active: string | null; splitting: boolean; editable: boolean;
  onSeek: (seconds: number) => void; onSplit: (seconds: number) => void; onActivate: (left: Scene) => void;
  onMove: (left: Scene, right: Scene, seconds: number) => void; onNudge: (left: Scene, right: Scene, frames: number) => void; onMerge: (index: number) => void;
};
const MIN_PX = 72;

export const joined = (scenes: Scene[], index: number, frameSec: number) =>
  index >= 0 && index + 1 < scenes.length && Math.abs(sec(scenes[index].out_t) - sec(scenes[index + 1].in_t)) < frameSec / 2;

export function BoundaryStrip({ scenes, views, duration, frameSec, time, selected, active, splitting, editable, onSeek, onSplit, onActivate, onMove, onNudge, onMerge }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ index: number; at: number } | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const removed = useRef<{ index: number; count: number } | null>(null);
  const total = Math.max(duration, scenes.length ? sec(scenes[scenes.length - 1].out_t) : 0) || 1;
  const pct = (seconds: number) => `${(seconds / total) * 100}%`;
  const toTime = (clientX: number) => {
    const box = strip.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * total / frameSec) * frameSec;
  };
  const clamp = (index: number, at: number) => Math.min(sec(scenes[index + 1].out_t) - frameSec, Math.max(sec(scenes[index].in_t) + frameSec, at));
  useEffect(() => {
    const merged = removed.current;
    if (!merged || scenes.length >= merged.count) return;
    removed.current = null;
    if (document.activeElement !== document.body) return;
    const handles = strip.current!.querySelectorAll<HTMLElement>('[role=slider]');
    (handles[Math.min(merged.index, handles.length - 1)] ?? strip.current!).focus();
  }, [scenes]);
  const down = (index: number) => (event: PointerEvent<HTMLElement>) => {
    if (!editable) return;
    event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); setDrag({ index, at: sec(scenes[index].out_t) });
  };
  const move = (event: PointerEvent) => {
    if (!drag) { setHover(toTime(event.clientX)); return; }
    const at = clamp(drag.index, toTime(event.clientX));
    if (at !== drag.at) { setDrag({ ...drag, at }); onSeek(at); }
  };
  const up = () => {
    if (!drag) return;
    const { index, at } = drag; setDrag(null);
    if (Math.abs(at - sec(scenes[index].out_t)) >= frameSec / 2) onMove(scenes[index], scenes[index + 1], at);
  };
  const press = (event: MouseEvent) => {
    if (drag) return;
    if (editable && (splitting || event.shiftKey)) onSplit(toTime(event.clientX));
    else onSeek(toTime(event.clientX));
  };
  const key = (index: number) => (event: KeyboardEvent) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    const remove = event.key === 'Delete' || event.key === 'Backspace';
    if ((!step && !remove) || !editable) return;
    event.preventDefault(); event.stopPropagation();
    if (remove) { removed.current = { index, count: scenes.length }; onMerge(index); }
    else onNudge(scenes[index], scenes[index + 1], step * (event.shiftKey ? 10 : 1));
  };
  return (
    <div className="bstrip-scroll">
      <div ref={strip} tabIndex={-1} className={splitting ? 'bstrip splitting' : 'bstrip'} style={{ width: `max(100%, ${scenes.length * MIN_PX}px)` }}
        onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)} onPointerLeave={() => setHover(null)} onClick={press}>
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
        {scenes.map((scene, index) => joined(scenes, index, frameSec) && (
          <span
            key={`h-${scene.id}`} role="slider" tabIndex={editable ? 0 : -1} aria-label={`씬 ${index + 1}, ${index + 2} 경계`}
            aria-valuemin={0} aria-valuemax={Math.round(total / frameSec)} aria-valuenow={Math.round((drag?.index === index ? drag.at : sec(scene.out_t)) / frameSec)}
            className={drag?.index === index ? 'bhandle drag' : scene.id === active ? 'bhandle on' : 'bhandle'} style={{ left: pct(drag?.index === index ? drag.at : sec(scene.out_t)) }}
            onPointerDown={down(index)} onKeyDown={key(index)} onFocus={() => onActivate(scene)} onClick={(e) => { e.stopPropagation(); onActivate(scene); }}
          />
        ))}
        {splitting && hover !== null && !drag && <i className="bguide" style={{ left: pct(hover) }} />}
        <i className="bplayhead" style={{ left: pct(time) }} />
      </div>
    </div>
  );
}
