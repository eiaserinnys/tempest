import type { DragEvent } from 'react';
import type { LibraryItem } from '../api';
import { probeOf } from '../doc/time';
import type { Scene } from '../doc/types';
import { filePiece, scenePiece, type Piece } from './ops';

export const SCENE_DRAG = 'application/x-tempest-scene';
export const MEDIA_DRAG = 'application/x-tempest-media';
export type DragItem = { kind: 'scene' | 'media'; id: string };
const TYPES = { scene: SCENE_DRAG, media: MEDIA_DRAG } as const;

export function startDrag(event: DragEvent, item: DragItem) {
  event.dataTransfer.setData(TYPES[item.kind], item.id);
  event.dataTransfer.effectAllowed = 'copy';
}

export function dragOf(event: DragEvent): DragItem | null {
  const kind = (['scene', 'media'] as const).find((k) => event.dataTransfer.types.includes(TYPES[k]));
  return kind ? { kind, id: event.dataTransfer.getData(TYPES[kind]) } : null;
}

export function pieceOfDrag(item: DragItem, scenes: Map<string, Scene>, files: LibraryItem[] | null): Piece | null {
  if (item.kind === 'scene') { const scene = scenes.get(item.id); return scene ? scenePiece(scene) : null; }
  const file = files?.find((f) => f.id === item.id);
  const duration = file ? probeOf(file.probe)?.duration ?? 0 : 0;
  return file && duration > 0 ? filePiece(file.id, duration) : null;
}
