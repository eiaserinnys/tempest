import { clampCellResize, createCellBounds } from '../../../../packages/edit-doc/src/cells';
import type { Cell, Cut, EditDoc } from '../doc/types';
import type { CellBox, Geometry } from './layout';

type CoreDoc = Parameters<typeof createCellBounds>[0];
const core = (doc: EditDoc) => doc as unknown as CoreDoc;

export const cellBounds = (doc: EditDoc, track: number, frame: number) => createCellBounds(core(doc), track, frame);
export const clampCell = (doc: EditDoc, id: string, edge: 'in' | 'out', frame: number) => clampCellResize(core(doc), id, edge, frame);

export const neighborCell = (geo: Geometry, box: CellBox) => {
  const lane = geo.cellsOn(box.track);
  return lane.find((other) => other.start === box.end) ?? lane.find((other) => other.end === box.start) ?? null;
};

export function mergePlan(geo: Geometry, a: CellBox, b: CellBox) {
  const [first, second] = a.start < b.start ? [a, b] : [b, a];
  const held = geo.lane(first.track)
    .filter((item) => item.kind === 'cut' ? item.cut.cell_id === first.id || item.cut.cell_id === second.id : item.start >= first.start && item.end <= second.end)
    .sort((x, y) => x.start - y.start);
  const kept: Cut | null = held[0]?.kind === 'cut' ? held[0].cut : null;
  return { cells: [first.cell, second.cell] as [Cell, Cell], held, kept, dropped: Math.max(0, held.length - 1), length: second.end - first.start };
}

const subjectParticle = (word: string) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code >= 0 && code <= 11171) return code % 28 ? '이' : '가';
  return /[013678lmnr]$/i.test(word) ? '이' : '가';
};

export const mergeLines = ([kept, lost, ...more]: string[]) => [
  { name: kept, tail: '만 남고' },
  { name: lost, tail: more.length ? ` 외 ${more.length}개가 빠져요` : `${subjectParticle(lost)} 빠져요` },
];

export type MergePlan = ReturnType<typeof mergePlan>;
