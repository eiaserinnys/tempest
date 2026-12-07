import type { EditDoc } from './types';

type Keyed = { id: string; rev: number };
const COLLECTIONS: [string, (doc: EditDoc) => Keyed[]][] = [
  ['컷', (doc) => doc.cuts], ['칸', (doc) => doc.cells], ['슬레이트', (doc) => doc.slates], ['음악 클립', (doc) => doc.audio.clips], ['마커', (doc) => doc.markers.list],
];

function countChanged(before: Keyed[], after: Keyed[]) {
  const was = new Map(before.map((item) => [item.id, item.rev]));
  const now = new Map(after.map((item) => [item.id, item.rev]));
  return [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id)).length;
}

export function describeChanges(before: EditDoc, after: EditDoc): string[] {
  const parts = COLLECTIONS.map(([name, pick]) => [name, countChanged(pick(before), pick(after))] as const).filter(([, count]) => count > 0).map(([name, count]) => `${name} ${count}개`);
  if (JSON.stringify(before.markers.beat_grid) !== JSON.stringify(after.markers.beat_grid)) parts.push('박자 격자');
  if (JSON.stringify([before.video_tracks, before.audio.order]) !== JSON.stringify([after.video_tracks, after.audio.order])) parts.push('트랙 배치');
  return parts;
}
