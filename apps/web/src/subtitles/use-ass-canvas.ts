import { useEffect, useRef, useState, type RefObject } from 'react';
import type JASSUB from 'jassub';
import type { AssWithFonts } from '../fonts/ass-font-files';

type View = { jassub: JASSUB; canvas: HTMLCanvasElement; fonts: Set<string>; applied: string };
type Sequence = { w: number; h: number; fps: { num: number; den: number } };

const HALF_MS = 0.0005;

export function useAssCanvas(host: RefObject<HTMLElement | null>, loaded: AssWithFonts | null, sequence: Sequence, frame: number) {
  const [view, setView] = useState<View | null>(null);
  const [applied, setApplied] = useState('');
  const [drawn, setDrawn] = useState<number | null>(null);
  const latest = useRef(loaded);
  const swapping = useRef(false);
  const generation = useRef(0);
  latest.current = loaded;
  const present = loaded !== null;
  const { w, h } = sequence;
  const { num, den } = sequence.fps;

  useEffect(() => {
    if (!present) return;
    let cancelled = false;
    let made: View | null = null;
    (async () => {
      const { default: Renderer } = await import('jassub');
      if (cancelled) return;
      const first = latest.current!;
      const canvas = document.createElement('canvas');
      canvas.className = 'pv-ass';
      host.current!.append(canvas);
      const jassub = new Renderer({ canvas, subContent: first.ass, fonts: first.fonts.map((font) => font.data), queryFonts: false });
      made = { jassub, canvas, fonts: new Set(first.fonts.map((font) => font.key)), applied: first.ass };
      await jassub.ready;
      if (cancelled) return;
      setView(made);
      setApplied(first.ass);
    })().catch((error: unknown) => console.warn(error));
    return () => {
      cancelled = true;
      setView(null);
      setApplied('');
      setDrawn(null);
      if (made) { made.canvas.remove(); made.jassub.destroy().catch(() => undefined); }
    };
  }, [present, host]);

  useEffect(() => {
    if (!view || !loaded || loaded.ass === view.applied) return;
    let cancelled = false;
    swapping.current = true;
    generation.current += 1;
    setDrawn(null);
    (async () => {
      const fresh = loaded.fonts.filter((font) => !view.fonts.has(font.key));
      for (const font of fresh) view.fonts.add(font.key);
      if (fresh.length) await view.jassub.renderer.addFonts(fresh.map((font) => font.data));
      await view.jassub.renderer.setTrack(loaded.ass);
      view.applied = loaded.ass;
      swapping.current = false;
      if (!cancelled) setApplied(loaded.ass);
    })().catch((error: unknown) => { swapping.current = false; console.warn(error); });
    return () => { cancelled = true; };
  }, [view, loaded]);

  useEffect(() => {
    if (!view || !applied || swapping.current) return;
    let cancelled = false;
    const mine = generation.current;
    view.jassub.manualRender({ mediaTime: frame * den / num + HALF_MS, expectedDisplayTime: 0, width: w, height: h }, true)
      .then(() => { if (!cancelled && generation.current === mine) setDrawn(frame); }, (error: unknown) => console.warn(error));
    return () => { cancelled = true; };
  }, [view, applied, frame, w, h, num, den]);

  return { canvas: view?.canvas ?? null, drawn };
}
