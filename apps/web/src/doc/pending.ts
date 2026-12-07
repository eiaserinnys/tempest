import type { EditDoc as StoredDoc, Op as StoredOp } from '@tempest/contracts';
import { applyOps, checkRevs, type OpContext } from '@tempest/edit-doc';
import { batchId } from './batch';
import type { EditDoc, Op, Outcome } from './types';

export type Merged = { amount: number; presses: number };
export type Change<D> = Op[] | ((base: D, merged: Merged) => Op[] | null);
export type ChangeOptions<D> = { merge?: string; amount?: number; idle?: boolean; sending?: (base: D, merged: Merged) => void };

export type Lane<D> = {
  confirmed: () => { version: number; doc: D };
  reduce: (doc: D, ops: Op[]) => D;
  send: (batchId: string, ops: Op[]) => Promise<{ version: number }>;
  reload: () => Promise<unknown>;
  failed: (error: unknown, ops: Op[]) => Outcome;
  changed: (listChanged: boolean) => void;
};

type Item<D> = {
  batchId: string; change: Change<D>; options: ChangeOptions<D>; merged: Merged;
  state: 'queued' | 'in_flight' | 'acked'; sent?: Op[]; ackVersion?: number;
  shown: boolean; dropped: Outcome; release: () => void; done: Promise<Outcome>;
};

const IDLE_MS = 300;

export function applyToDoc(doc: EditDoc, ops: Op[], context: OpContext): EditDoc {
  const stored = doc as unknown as StoredDoc;
  if (checkRevs(stored, ops as StoredOp[]).length) throw new Error('stale ops');
  return applyOps(stored, ops as StoredOp[], context).doc as unknown as EditDoc;
}

const opsOf = <D>(item: Item<D>, base: D) => item.sent ?? (typeof item.change === 'function' ? item.change(base, item.merged) : item.change);

export class PendingEdits<D> {
  private items: Item<D>[] = [];
  private tail: Promise<unknown> = Promise.resolve();
  private tasks = 0;
  private open: Item<D> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly lane: Lane<D>) {}

  get busy() { return this.tasks > 0; }
  get size() { return this.items.length; }

  view(confirmed = this.lane.confirmed().doc): D { return this.overlay(confirmed, this.items); }

  apply(change: Change<D>, options: ChangeOptions<D> = {}): Promise<Outcome> {
    const last = this.open;
    if (last && options.merge !== undefined && last.options.merge === options.merge) {
      last.change = change;
      last.options = options;
      last.merged = { amount: last.merged.amount + (options.amount ?? 0), presses: last.merged.presses + 1 };
      this.arm(last);
      this.lane.changed(true);
      return last.done;
    }
    this.release();
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    const item: Item<D> = { batchId: batchId(), change, options, merged: { amount: options.amount ?? 0, presses: 1 }, state: 'queued', shown: false, dropped: 'ok', release, done: Promise.resolve('ok') };
    this.items.push(item);
    this.open = item;
    item.done = this.enqueue(async () => { await released; return this.deliver(item); });
    this.arm(item);
    this.lane.changed(true);
    return item.done;
  }

  barrier<T>(task: () => Promise<T>): Promise<T> {
    this.release();
    this.open = null;
    const run = this.enqueue(task);
    this.lane.changed(false);
    return run;
  }

  release() {
    clearTimeout(this.timer);
    this.open?.release();
  }

  confirm(version: number, applied: ReadonlySet<string> = new Set()) {
    this.items = this.items.filter((item) => !applied.has(item.batchId) && !(item.state === 'acked' && item.ackVersion! <= version));
  }

  private arm(item: Item<D>) {
    clearTimeout(this.timer);
    if (item.options.idle) this.timer = setTimeout(item.release, IDLE_MS);
    else item.release();
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    this.tasks += 1;
    const run = this.tail.then(task).finally(() => {
      this.tasks -= 1;
      if (!this.tasks) this.lane.changed(false);
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  private overlay(confirmed: D, items: Item<D>[]): D {
    return items.reduce((doc, item) => {
      item.shown = false;
      try {
        const ops = opsOf(item, doc);
        if (!ops?.length) return doc;
        const next = this.lane.reduce(doc, ops);
        item.shown = true;
        return next;
      } catch { return doc; }
    }, confirmed);
  }

  private remove(item: Item<D>) {
    this.items = this.items.filter((other) => other !== item);
    if (this.open !== item) return;
    this.open = null;
    item.release();
  }

  private async deliver(item: Item<D>): Promise<Outcome> {
    if (this.open === item) this.open = null;
    if (!this.items.includes(item)) return item.dropped;
    let ops: Op[] = [];
    try {
      const base = this.overlay(this.lane.confirmed().doc, this.items.slice(0, this.items.indexOf(item)));
      item.options.sending?.(base, item.merged);
      ops = opsOf(item, base) ?? [];
      if (!ops.length) {
        this.remove(item);
        this.lane.changed(true);
        return 'ok';
      }
      item.sent = ops;
      item.state = 'in_flight';
      const { version } = await this.lane.send(item.batchId, ops);
      item.state = 'acked';
      item.ackVersion = version;
      const waiting = this.size;
      this.confirm(this.lane.confirmed().version);
      if (this.size !== waiting) this.lane.changed(true);
      await this.lane.reload();
      return 'ok';
    } catch (error) {
      return this.items.includes(item) ? this.reject(item, error, ops) : 'ok';
    }
  }

  private async reject(item: Item<D>, error: unknown, ops: Op[]): Promise<Outcome> {
    this.view();
    const later = this.items.slice(this.items.indexOf(item) + 1).filter((other) => other.shown);
    this.remove(item);
    const outcome = this.lane.failed(error, ops);
    this.lane.changed(true);
    await this.lane.reload();
    this.view();
    for (const other of later.filter((candidate) => !candidate.shown && candidate.state === 'queued')) {
      other.dropped = outcome;
      this.remove(other);
    }
    this.lane.changed(true);
    return outcome;
  }
}
