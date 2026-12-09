import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { proxyFrame, proxyFrameTime } from '../doc/time';
import type { Rational } from '../doc/types';
import { VideoIcon } from '../icons';
import { SoundButton } from '../ui/controls';
import { usePlayerSound } from './sound';

export type PlayerHandle = { seekFrame: (frame: number) => void; seekTime: (seconds: number) => void; toggle: () => void; frame: () => number; playing: () => boolean };
type Props = {
  url: string | null; fps: Rational | null; onTime: (seconds: number) => void; badge?: string;
  run?: string; from?: number; until?: number | null; onFail?: () => void; onReady?: () => void; fail?: ReactNode; children?: ReactNode;
};

export const ProxyPlayer = forwardRef<PlayerHandle, Props>(function ProxyPlayer({ url, fps, onTime, badge, run, from = 0, until = null, onFail, onReady, fail, children }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const { muted, choose, play } = usePlayerSound(video);
  const tick = useRef(0);
  const range = useRef({ from, until });
  range.current = { from, until };
  const last = useRef(0);
  useEffect(() => setFailed(false), [url]);
  const report = (e: SyntheticEvent<HTMLVideoElement>) => onTime(e.currentTarget.currentTime);
  useImperativeHandle(ref, () => ({
    seekFrame: (frame) => { const v = video.current; if (!v || !fps) return; v.pause(); v.currentTime = proxyFrameTime(Math.max(0, frame), fps); last.current = v.currentTime; onTime(v.currentTime); },
    seekTime: (seconds) => { const v = video.current; if (!v) return; v.currentTime = seconds; last.current = seconds; onTime(seconds); },
    toggle: () => { const v = video.current; if (!v) return; if (v.paused) play(); else v.pause(); },
    frame: () => (video.current && fps ? proxyFrame(video.current.currentTime, fps) : 0),
    playing: () => Boolean(video.current && !video.current.paused && !video.current.ended),
  }), [fps, onTime]);
  useEffect(() => {
    const loop = () => {
      const v = video.current;
      if (v && !v.paused) {
        const stop = range.current.until;
        if (stop !== null && last.current < stop && v.currentTime >= stop) { v.pause(); v.currentTime = stop; }
        last.current = v.currentTime;
        onTime(v.currentTime);
      }
      tick.current = requestAnimationFrame(loop);
    };
    tick.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(tick.current);
  }, [onTime]);
  useEffect(() => {
    const v = video.current;
    if (run === undefined || !v) return;
    const go = () => { v.currentTime = range.current.from; last.current = range.current.from; play(); };
    if (v.readyState >= 1) { go(); return; }
    v.addEventListener('loadedmetadata', go, { once: true });
    return () => v.removeEventListener('loadedmetadata', go);
  }, [run, url]);
  return (
    <div className="proxy-stage">
      {badge && <span className="badge on-scrim stage-badge">{badge}</span>}
      {url && !failed
        ? <video ref={video} src={url} crossOrigin="anonymous" muted={muted} playsInline preload="auto" onPlay={report} onPause={report} onEnded={report} onSeeked={report} onLoadedMetadata={onReady} onError={() => { setFailed(true); onFail?.(); }} />
        : <span className="thumb-blank"><VideoIcon large />{failed && fail ? fail : <span className="meta">{failed ? '재생하지 못했어요' : '저해상도본을 만드는 중이에요'}</span>}</span>}
      {url && !failed && <SoundButton muted={muted} onChange={choose} />}
      {children}
    </div>
  );
});
