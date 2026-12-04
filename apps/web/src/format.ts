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
