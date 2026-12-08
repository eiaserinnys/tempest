import { z } from 'zod';

const id = z.string().min(1);
export const selection = z.object({
  view: z.enum(['timeline', 'shorts']),
  frame: z.number().int().min(0),
  item: z.object({ kind: z.enum(['cut', 'cell', 'clip', 'slate']), id }).nullable(),
  cue: z.object({ id, lang: id }).nullable(),
});
export type Selection = z.infer<typeof selection>;
