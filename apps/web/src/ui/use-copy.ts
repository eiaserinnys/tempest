import { useEffect, useState } from 'react';

const COPIED_MS = 2000;
let clearShown = () => {};

export function useCopy() {
  const [shown, setShown] = useState<{ ok: boolean; at: number } | null>(null);
  const show = (ok: boolean) => {
    clearShown();
    clearShown = () => setShown(null);
    setShown({ ok, at: Date.now() });
  };
  const copy = (text: string) => {
    const written = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('clipboard unavailable'));
    void written.then(() => show(true), () => show(false));
  };
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setShown(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  return { copied: shown?.ok === true, failed: shown?.ok === false, copy };
}
