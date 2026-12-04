import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { proxyFrame, proxyFrameTime } from '../doc/time';
import type { Rational } from '../doc/types';
import { VideoIcon } from '../icons';

export type PlayerHandle = { seekFrame: (frame: number) => void; toggle: () => void; frame: () => number; playing: () => boolean };
type Props = { url: string | null; fps: Rational | null; onTime: (seconds: number) => void; badge?: string };

export const ProxyPlayer = forwardRef<PlayerHandle, Props>(function ProxyPlayer({ url, fps, onTime, badge }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const tick = useRef(0);
  useEffect(() => setFailed(false), [url]);
  useImperativeHandle(ref, () => ({
    seekFrame: (frame) => { const v = video.current; if (!v || !fps) return; v.pause(); v.currentTime = proxyFrameTime(Math.max(0, frame), fps); onTime(v.currentTime); },
    toggle: () => { const v = video.current; if (!v) return; if (v.paused) void v.play(); else v.pause(); },
    frame: () => (video.current && fps ? proxyFrame(video.current.currentTime, fps) : 0),
    playing: () => Boolean(video.current && !video.current.paused),
  }), [fps, onTime]);
  useEffect(() => {
    const loop = () => { const v = video.current; if (v && !v.paused) onTime(v.currentTime); tick.current = requestAnimationFrame(loop); };
    tick.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(tick.current);
  }, [onTime]);
  return (
    <div className="proxy-stage">
      {badge && <span className="badge on-scrim stage-badge">{badge}</span>}
      {url && !failed
        ? <video ref={video} src={url} muted playsInline preload="auto" onSeeked={(e) => onTime(e.currentTarget.currentTime)} onError={() => setFailed(true)} />
        : <span className="thumb-blank"><VideoIcon large /><span className="meta">{failed ? '재생하지 못했어요' : '저해상도본을 만드는 중이에요'}</span></span>}
    </div>
  );
});
