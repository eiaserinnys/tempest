import { useSyncExternalStore } from 'react';
import type { PersonName } from './api';

let invited = new Map<string, string>();
const listeners = new Set<() => void>();

export async function refreshPeople(fetchPeople: () => Promise<PersonName[]>) {
  const list = await fetchPeople().catch(() => null);
  if (!list) return;
  const next = new Map(list.map((person) => [person.by, person.name]));
  if (next.size === invited.size && [...next].every(([by, name]) => invited.get(by) === name)) return;
  invited = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePeople() {
  return useSyncExternalStore(subscribe, () => invited);
}

export function personName(by: string) {
  if (by.startsWith('invite:')) return invited.get(by) ?? '작업자';
  if (by.startsWith('agent:')) return by.slice(6);
  return by.includes('@') ? by.split('@')[0] : by;
}
