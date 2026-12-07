import { fpsValue, PX_PER_SECOND, type Geometry } from './layout';

const FRAME_TICK_PX = 4;
const FRAME_LABEL_PX = 72;
const FRAME_STEPS = [1, 2, 5, 10, 15, 30];
const BEFORE_END_LABEL_PX = PX_PER_SECOND * 2;

const BEAT_LINE_MIN_PX = 8;

export type Mark = { key: string; x: number; kind: 'unit' | 'frame'; major: boolean; label: string | null; end: boolean };

export const beatLines = (geo: Geometry, marks: Mark[]) => {
  const crowded = geo.framesPerBeat() * geo.pxPerFrame() < BEAT_LINE_MIN_PX;
  return marks.filter((mark) => mark.kind === 'unit' && (mark.major || !crowded));
};

const labelStride = (unit: number) => { let stride = 1; while (stride * unit < PX_PER_SECOND) stride *= 2; return stride; };

export function rulerMarks(geo: Geometry, from: number, to: number): Mark[] {
  const { grid } = geo;
  const fps = fpsValue(geo.fps);
  const ppf = geo.pxPerFrame();
  const unitFrame = (unit: number) => (grid ? geo.beatFrame(unit) : unit * fps);
  const name = (unit: number) => (grid ? `${unit + 1}` : `${unit}s`);
  const atEnd = (frame: number) => geo.width() - geo.x(frame) < PX_PER_SECOND;
  const major = grid ? grid.bars : 5;
  const count = grid ? geo.beats : Math.floor(geo.frames / fps);
  const unitPx = geo.framesPerBeat() * ppf;
  const every = geo.zoom > 1 ? labelStride(Math.floor(geo.framesPerBeat()) * ppf) : major * labelStride(major * unitPx);
  const tickStep = geo.zoom > 1 ? FRAME_STEPS.find((step) => step * ppf >= FRAME_TICK_PX) : undefined;
  const labelStep = tickStep ? tickStep * Math.ceil(FRAME_LABEL_PX / (tickStep * ppf)) : 0;
  const marks: Mark[] = [];
  const frameMarks = (step: number, first: number, base: number, after: number, next: number, text: (offset: number) => string) => {
    const beforeNext = atEnd(next) ? BEFORE_END_LABEL_PX : FRAME_LABEL_PX;
    for (let frame = first; frame < next && frame <= geo.frames; frame += step) {
      const left = geo.x(frame);
      if (left < from || left > to) continue;
      const offset = frame - base;
      const clear = (frame - after) * ppf >= FRAME_LABEL_PX && (next - frame) * ppf >= beforeNext && geo.width() - left >= FRAME_LABEL_PX;
      marks.push({ key: `f${frame}`, x: left, kind: 'frame', major: false, label: clear && offset % labelStep === 0 ? text(offset) : null, end: false });
    }
  };
  const start = Math.max(0, Math.floor((from / ppf - (grid?.offset_frame ?? 0)) / geo.framesPerBeat()) - 1);
  if (grid && tickStep && start === 0) frameMarks(tickStep, 0, 0, -Infinity, grid.offset_frame, (offset) => `${offset}f`);
  for (let unit = start; unit <= count && geo.x(unitFrame(unit)) <= to; unit++) {
    const at = unitFrame(unit);
    const x = geo.x(at);
    const end = atEnd(at);
    const labelled = unit % every === 0 && (!end || every * unitPx >= BEFORE_END_LABEL_PX);
    marks.push({ key: `u${unit}`, x, kind: 'unit', major: unit % major === 0, label: labelled ? name(unit) : null, end });
    const base = Math.round(at);
    if (tickStep) frameMarks(tickStep, base + tickStep, base, at, unitFrame(unit + 1), (offset) => `${name(unit)} ${offset}f`);
  }
  return marks;
}
