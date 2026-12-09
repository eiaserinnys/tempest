import { useState, type RefObject } from 'react';

const KEY = 'tempest.player.muted';

function loadMuted() {
  try { return localStorage.getItem(KEY) === 'true'; } catch { return false; }
}

function saveMuted(muted: boolean) {
  try { localStorage.setItem(KEY, String(muted)); } catch { return; }
}

export function usePlayerSound(video: RefObject<HTMLVideoElement | null>) {
  const [muted, setMuted] = useState(loadMuted);
  const choose = (next: boolean) => { saveMuted(next); setMuted(next); };
  const play = () => {
    const v = video.current;
    if (!v) return;
    void v.play().catch((error: unknown) => {
      if (v.muted || !(error instanceof DOMException) || error.name !== 'NotAllowedError') return;
      v.muted = true;
      setMuted(true);
      void v.play().catch(() => undefined);
    });
  };
  return { muted, choose, play };
}
