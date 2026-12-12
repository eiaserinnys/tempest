import { useEffect, useMemo, useRef } from 'react';
import { writeAss } from '../../../../packages/edit-doc/src/ass-write';
import type { Media } from '../api';
import type { EditDoc, TextCue } from '../doc/types';
import { useAssWithFonts } from '../fonts/ass-font-files';
import { useAssCanvas } from '../subtitles/use-ass-canvas';

export function TextLayer({ doc, lang, frame, media, library }: { doc: EditDoc; lang: string; frame: number; media: Media[]; library: ReadonlySet<string> }) {
  const layer = useRef<HTMLDivElement>(null);
  const { w, h } = doc.sequence;
  const cues = (doc.texts[lang] ?? []) as TextCue[];
  const ass = useMemo(() => (cues.length ? writeAss(doc as unknown as Parameters<typeof writeAss>[0], lang) : null), [doc, lang, cues.length]);
  const loaded = useAssWithFonts(ass, media, doc.project.id, library);
  const { canvas, drawn } = useAssCanvas(layer, loaded, doc.sequence, frame);
  useEffect(() => {
    if (!canvas) return;
    const element = layer.current!;
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      const room = { w: element.clientWidth * ratio, h: element.clientHeight * ratio };
      const wide = room.w * h <= room.h * w;
      const width = wide ? Math.round(room.w) : Math.round(Math.round(room.h) * w / h);
      const height = wide ? Math.round(width * h / w) : Math.round(room.h);
      Object.assign(canvas.style, {
        width: `${width / ratio}px`, height: `${height / ratio}px`,
        left: `${Math.round((room.w - width) / 2) / ratio}px`, top: `${Math.round((room.h - height) / 2) / ratio}px`,
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [canvas, w, h]);
  const showing = cues.filter((cue) => cue.text && cue.seq_in <= frame && frame < cue.seq_out).sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
  return <div ref={layer} className="pv-text" data-cues={showing.map((cue) => cue.id).join(' ')} data-drawn-frame={drawn ?? undefined} />;
}
