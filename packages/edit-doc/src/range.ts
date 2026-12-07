import type { Rational } from '@tempest/contracts';
import { need, OpError, type OpContext } from './context.js';
import { compare, rat, seconds } from './time.js';

const zero = rat(0, 1);

export function checkRange(ctx: OpContext, media: string, inT: Rational, outT: Rational) {
  const source = need(ctx.media(media), `media not found: ${media}`);
  if (compare(outT, inT) <= 0) throw new OpError('src_out_t must follow src_in_t');
  if (compare(inT, zero) < 0) throw new OpError('source range starts before the source');
  if (source.duration != null && seconds(outT) > source.duration + 1e-9) throw new OpError('source range ends after the source');
}
