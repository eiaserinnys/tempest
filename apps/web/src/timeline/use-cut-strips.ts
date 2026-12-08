import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import type { Cut, MediaDetail } from '../doc/types';
import type { Geometry } from './layout';
import { cutStrip, stripLayout } from './thumb-strip';

type Spec = { geo: Geometry; canvas: RefObject<HTMLElement | null>; from: number; to: number; detail: (media: string) => MediaDetail | undefined; onStrips: (media: string[]) => void };

export function useCutStrips({ geo, canvas, from, to, detail, onStrips }: Spec) {
  const [bar, setBar] = useState({ height: 0, border: 0 });
  useLayoutEffect(() => {
    const clip = canvas.current?.querySelector<HTMLElement>('.clip.cut');
    if (!clip) return;
    const height = clip.clientHeight; const border = clip.offsetHeight - height;
    if (height !== bar.height || border !== bar.border) setBar({ height, border });
  });
  const widthOf = (cut: Cut) => geo.x(cut.seq_out) - geo.x(cut.seq_in) - bar.border;
  const wanted = [...new Set(geo.doc.cuts.filter((cut) => {
    const found = detail(cut.media);
    return found?.thumbs && stripLayout(found, widthOf(cut), bar.height).frameCount > 1;
  }).map((cut) => cut.media))].sort().join(',');
  useEffect(() => { if (wanted) onStrips(wanted.split(',')); }, [wanted, onStrips]);
  return (cut: Cut) => cutStrip({ cut, fps: geo.fps, detail: detail(cut.media), width: widthOf(cut), height: bar.height, from: from - geo.x(cut.seq_in), to: to - geo.x(cut.seq_in) });
}
