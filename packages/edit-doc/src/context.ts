import type { EditDoc, Rational } from '@tempest/contracts';

export type OpContext = {
  media(id: string): { duration?: number | null } | undefined;
  scene(id: string): { media: string; in_t: Rational; out_t: Rational } | undefined;
  music(id: string): { bpm: number; offset: number } | undefined;
};
export class OpError extends Error {
  constructor(message: string, public opIndex?: number) { super(message); }
}
export type OpResult = { id?: string; changed_length?: string[] } | void;
export type Handler<A> = (doc: EditDoc, args: A, target: string | undefined, ctx: OpContext) => OpResult;

export function need<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new OpError(message);
  return value;
}
export function unique(items: { id: string }[], id: string) {
  if (items.some((item) => item.id === id)) throw new OpError(`id already exists: ${id}`);
}
export function defined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
