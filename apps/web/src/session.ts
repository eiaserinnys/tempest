import { ApiError, type Me } from './api';
import type { StatusKind } from './screens/status';

export const WORKER_MARK = 'tempest:worker';
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type Session = { status: 'loading' } | { status: 'ready'; me: Me } | { status: 'blocked'; kind: StatusKind };

export function blockedKind(error: unknown, storage: Storage): StatusKind {
  if (!(error instanceof ApiError)) return 'offline';
  if (error.status === 401) return storage.getItem(WORKER_MARK) ? 'invite-ended' : 'login';
  if (error.status === 403) return 'forbidden';
  if (error.status === 410) return 'expired';
  return 'offline';
}

export async function resolveSession(pathname: string, me: () => Promise<Me>, storage: Storage): Promise<Session> {
  if (pathname.startsWith('/u/')) return { status: 'blocked', kind: 'expired' };
  if (pathname === '/auth/denied') return { status: 'blocked', kind: 'forbidden' };
  try {
    const who = await me();
    if (who.role === 'worker') storage.setItem(WORKER_MARK, '1');
    if (who.role === 'director') storage.removeItem(WORKER_MARK);
    return { status: 'ready', me: who };
  } catch (error) {
    return { status: 'blocked', kind: blockedKind(error, storage) };
  }
}
