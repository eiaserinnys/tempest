import { clock, sec } from '../doc/time';
import type { Cut } from '../doc/types';

type SourceRange = Pick<Cut, 'src_in_t' | 'src_out_t'>;

export const sourceRangeLabel = (cut: SourceRange) => `${clock(sec(cut.src_in_t), 2)} → ${clock(sec(cut.src_out_t), 2)}`;

export const sourceRangeText = (mediaName: string, cut: SourceRange) =>
  `${mediaName} ${sec(cut.src_in_t).toFixed(3)}초 ~ ${sec(cut.src_out_t).toFixed(3)}초 (${sourceRangeLabel(cut)})`;
