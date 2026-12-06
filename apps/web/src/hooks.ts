import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { JobView } from './api';
import type { Emitter } from './doc/emitter';

export function useStore<S>(store: Emitter<S>) {
  return useSyncExternalStore(store.subscribe, () => store.state);
}

export type ProjectEvent =
  | { type: 'hello'; version: number } | { type: 'doc'; version: number; batch_id: string; by: string }
  | { type: 'job'; job: JobView } | { type: 'hold'; hold: boolean } | { type: 'library' };

export function useProjectEvents(projectIds: string[], onEvent: (event: ProjectEvent) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const key = [...projectIds].sort().join(',');
  useEffect(() => {
    if (!key || typeof EventSource === 'undefined') return;
    const sources = key.split(',').map((projectId) => {
      const source = new EventSource(`/api/projects/${encodeURIComponent(projectId)}/events`);
      for (const type of ['hello', 'doc', 'job', 'hold', 'library']) {
        source.addEventListener(type, (message) => handler.current({ type, ...JSON.parse((message as MessageEvent<string>).data) } as ProjectEvent));
      }
      return source;
    });
    return () => { for (const source of sources) source.close(); };
  }, [key]);
}

export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; value: T }>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    load().then((value) => alive && setState({ status: 'ready', value }), () => alive && setState({ status: 'error' }));
    return () => { alive = false; };
  }, [...deps, tick]);
  return { state, reload: () => setTick((n) => n + 1), retry: () => { setState({ status: 'loading' }); setTick((n) => n + 1); } };
}
