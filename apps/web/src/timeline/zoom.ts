import { clampZoom } from './layout';

const KEY = 'tempest.timeline.zoom';
export const ZOOM_STEP = 1.5;
export const WHEEL_ZOOM = 0.0025;

export function loadZoom() {
  try {
    const stored = Number(localStorage.getItem(KEY));
    return stored > 0 ? clampZoom(stored) : 1;
  } catch { return 1; }
}

export function saveZoom(zoom: number) {
  try { localStorage.setItem(KEY, String(zoom)); } catch { return; }
}

export type ZoomControls = { value: number; min: number; zoomIn: () => void; zoomOut: () => void; fit: () => void };
