import { useEffect, useRef, useState, type RefObject } from 'react';
import { ExitFullscreenIcon, FullscreenIcon } from '../icons';

export function FullscreenButton({ stage }: { stage: RefObject<HTMLDivElement | null> }) {
  const button = useRef<HTMLButtonElement>(null);
  const target = useRef<HTMLElement | null>(null);
  const [active, setActive] = useState(false);
  const fallback = useRef(false);
  const close = () => {
    if (fallback.current) {
      target.current?.classList.remove('preview-fullscreen-fallback');
      fallback.current = false; setActive(false); button.current?.focus(); target.current = null;
    } else if (document.fullscreenElement === target.current) void document.exitFullscreen();
  };
  useEffect(() => {
    const changed = () => {
      if (document.fullscreenElement === target.current && target.current) setActive(true);
      else if (target.current && !fallback.current) { setActive(false); button.current?.focus(); target.current = null; }
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (fallback.current || document.fullscreenElement === target.current && target.current)) {
        event.preventDefault(); event.stopPropagation(); close();
      }
    };
    document.addEventListener('fullscreenchange', changed);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      document.removeEventListener('keydown', key, true);
      target.current?.classList.remove('preview-fullscreen-fallback');
    };
  }, []);
  const toggle = async () => {
    if (active) { close(); return; }
    const panel = stage.current?.closest<HTMLElement>('section');
    if (!panel) return;
    target.current = panel;
    if (panel.requestFullscreen) {
      try { await panel.requestFullscreen(); return; } catch { }
    }
    fallback.current = true; panel.classList.add('preview-fullscreen-fallback'); setActive(true);
  };
  return <button ref={button} type="button" className="ibtn solid preview-fullscreen" aria-label={active ? '전체 화면 종료' : '전체 화면'} title={active ? '전체 화면 종료' : '전체 화면'} onClick={() => void toggle()}>{active ? <ExitFullscreenIcon /> : <FullscreenIcon />}</button>;
}
