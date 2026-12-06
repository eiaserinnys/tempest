import type { PersonName } from './api';

let invited = new Map<string, string>();

export async function loadPeople(fetchPeople: () => Promise<PersonName[]>) {
  invited = await fetchPeople().then((list) => new Map(list.map((person) => [person.by, person.name])), () => new Map());
}

export function personName(by: string) {
  if (by.startsWith('invite:')) return invited.get(by) ?? '작업자';
  if (by.startsWith('agent:')) return by.slice(6);
  return by.includes('@') ? by.split('@')[0] : by;
}
