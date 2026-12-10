import type { Probe } from './doc/types';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

export function formatBytes(bytes: number) {
  let value = bytes; let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) { value /= 1024; unit++; }
  return `${unit === 0 ? value : value.toFixed(value < 10 ? 1 : 0)}${UNITS[unit]}`;
}

export function formatRate(bytesPerSecond: number) {
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatLeft(bytes: number, bytesPerSecond: number) {
  if (bytesPerSecond <= 0) return null;
  const minutes = Math.ceil(bytes / bytesPerSecond / 60);
  return minutes <= 1 ? '1분 안에 끝나요' : `약 ${minutes}분 남음`;
}

export function extension(name: string) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export type SourceFacts = { resolution: string | null; fps: string | null };

export function sourceFacts(kind: string, probe: Probe | null): SourceFacts {
  if (kind !== 'video' && kind !== 'image') return { resolution: null, fps: null };
  const resolution = probe?.width && probe.height ? `${probe.width}×${probe.height}` : null;
  const fps = kind === 'video' && probe?.fps_num && probe.fps_den
    ? `${(probe.fps_num / probe.fps_den).toFixed(2).replace(/\.?0+$/, '')} fps`
    : null;
  return { resolution, fps };
}
