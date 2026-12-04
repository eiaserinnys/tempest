export class Emitter<S> {
  private listeners = new Set<() => void>();
  constructor(protected current: S) {}
  get state() { return this.current; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  protected set(change: Partial<S>) { this.current = { ...this.current, ...change }; for (const listener of this.listeners) listener(); }
}
