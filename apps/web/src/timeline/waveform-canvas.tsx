import { memo, useLayoutEffect, useRef } from 'react';
import { waveBars, type WaveSpec } from './waveform';

type Props = Omit<WaveSpec, 'barWidth'>;

export const Waveform = memo(function Waveform(spec: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const node = canvas.current!;
    const style = getComputedStyle(node);
    const line = parseFloat(style.getPropertyValue('--line-w'));
    const barWidth = line * 3;
    const bars = waveBars({ ...spec, barWidth });
    const origin = bars[0]?.x ?? 0;
    const width = bars.length ? Math.min((spec.clip.seq_out - spec.clip.seq_in) * spec.pxPerFrame, bars[bars.length - 1].x + barWidth) - origin : 0;
    node.style.left = `${origin - node.parentElement!.clientLeft}px`;
    node.style.width = `${width}px`;
    const height = node.clientHeight;
    const scale = window.devicePixelRatio || 1;
    node.width = Math.round(width * scale);
    node.height = Math.round(height * scale);
    const context = node.getContext('2d')!;
    context.scale(scale, scale);
    context.fillStyle = style.color;
    for (const bar of bars) {
      context.globalAlpha = bar.opacity;
      context.fillRect(bar.x - origin, height * (1 - bar.height), line * 2, height * bar.height);
    }
  });
  return <canvas ref={canvas} aria-hidden="true" />;
});
