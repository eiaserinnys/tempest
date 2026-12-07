import type { ProjectKind } from './api';
import { rateLabel } from './screens/rates';

export type KindView = { label: string; frame: string | null; rate: string | null; color: string; vertical: boolean };

const COLORS = ['var(--accent)', 'var(--info)', 'var(--ok)', 'var(--agent)'];
const UNKNOWN: KindView = { label: '종류 없음', frame: null, rate: null, color: 'var(--text-3)', vertical: false };

export function kindView(kinds: ProjectKind[], id: string | undefined): KindView {
  const at = kinds.findIndex((kind) => kind.id === id);
  if (at < 0) return UNKNOWN;
  const { name, sequence: { w, h, out_fps } } = kinds[at];
  return { label: name, frame: `${w}×${h}`, rate: rateLabel(out_fps), color: COLORS[at % COLORS.length], vertical: h > w };
}
