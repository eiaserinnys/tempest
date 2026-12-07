export const mediaExtensions = {
  audio: ['.mp3', '.wav', '.aac', '.m4a', '.flac', '.ogg'],
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
  font: ['.ttf', '.otf'],
  prproj: ['.prproj'],
  video: ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.mxf', '.mts', '.m2ts', '.wmv'],
} as const;

export type MediaKind = keyof typeof mediaExtensions;

export function knownMediaKind(name: string): MediaKind | null {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  return (Object.keys(mediaExtensions) as MediaKind[]).find((kind) => (mediaExtensions[kind] as readonly string[]).includes(ext)) ?? null;
}

export const MEDIA_BATCH_LIMIT = 1000;
