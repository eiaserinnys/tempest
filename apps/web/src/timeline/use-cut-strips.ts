import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Cut, MediaDetail } from '../doc/types';
import type { CutPicturesState } from './cut-pictures';
import type { Geometry } from './layout';
import { cutStrip, stripLayout, type CutStrip } from './thumb-strip';

type Range = { from: number; to: number };
type Spec = Range & { geo: Geometry; canvas: RefObject<HTMLElement | null>; seen: Range; settled: boolean; detail: (media: string) => MediaDetail | undefined; onStrips: (media: string[]) => void };
type Drawn = { strip: CutStrip; width: number };

const stretched = ({ strip, width }: Drawn, now: number): CutStrip => ({ ...strip, frameW: strip.frameW * (now / width) });

function covers(drawn: Drawn, width: number, seen: Range) {
  const { frameW, tiles } = stretched(drawn, width);
  return tiles[0].index * frameW <= Math.max(0, seen.from) + 1 && (tiles[tiles.length - 1].index + 1) * frameW >= Math.min(width, seen.to) - 1;
}

export function useCutStrips({ geo, canvas, from, to, seen, settled, detail, onStrips }: Spec) {
  const [bar, setBar] = useState({ height: 0, border: 0 });
  const [, setRead] = useState(0);
  const drawn = useRef(new Map<string, Drawn>());
  const asked = useRef(new Map<string, Drawn & { waiting: boolean }>());
  const broken = useRef(new Set<string>());
  const read = () => {
    let changed = false;
    for (const [id, { strip, width, waiting }] of asked.current) {
      const images = [...(canvas.current?.querySelectorAll<HTMLImageElement>(`[data-cut="${id}"] img[${waiting ? 'data-next' : 'data-tile'}]`) ?? [])];
      if (images.some((image) => image.complete && !image.naturalWidth)) {
        broken.current.add(`${id} ${strip.layout}`); asked.current.delete(id); drawn.current.delete(id); changed = true;
      } else if (images.length === strip.tiles.length && images.every((image) => image.complete)) {
        drawn.current.set(id, { strip, width }); changed ||= waiting;
      }
    }
    if (changed) setRead((count) => count + 1);
  };
  useLayoutEffect(() => {
    read();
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
  return (cut: Cut): CutPicturesState => {
    const width = widthOf(cut); const left = geo.x(cut.seq_in);
    const before = drawn.current.get(cut.id);
    const kept = before ? stretched(before, width) : null;
    asked.current.delete(cut.id);
    if (!settled) return { shown: kept, next: null, read };
    const next = cutStrip({ cut, fps: geo.fps, detail: detail(cut.media), width, height: bar.height, from: from - left, to: to - left });
    if (!next?.tiles.length) { drawn.current.delete(cut.id); return { shown: next, next: null, read }; }
    if (broken.current.has(`${cut.id} ${next.layout}`)) return { shown: null, next: null, read };
    const waiting = before?.strip.layout !== next.layout;
    asked.current.set(cut.id, { strip: next, width, waiting });
    if (!waiting) return { shown: next, next: null, read };
    const keep = before !== undefined && covers(before, width, { from: seen.from - left, to: seen.to - left });
    if (!keep) drawn.current.delete(cut.id);
    return { shown: keep ? kept : null, next, read };
  };
}
