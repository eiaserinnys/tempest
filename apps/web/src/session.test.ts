import { describe, expect, it } from 'vitest';
import { ApiError, type Me } from './api';
import { resolveSession, WORKER_MARK } from './session';

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); }, values };
}
const unauthorized = () => Promise.reject(new ApiError(401, 'Unauthorized'));
const worker: Me = { role: 'worker', actor: 'invite:i1' };

describe('들어오기 실패 화면', () => {
  it('작업자 표시가 남은 브라우저가 401을 받으면 초대 끝남 안내를 그린다', async () => {
    const storage = memory();
    expect(await resolveSession('/', () => Promise.resolve(worker), storage)).toEqual({ status: 'ready', me: worker });
    expect(storage.values.get(WORKER_MARK)).toBeTruthy();
    expect(await resolveSession('/', unauthorized, storage)).toEqual({ status: 'blocked', kind: 'invite-ended' });
  });

  it('표시가 없는 브라우저가 401을 받으면 Google 로그인 안내를 그린다', async () => {
    expect(await resolveSession('/', unauthorized, memory())).toEqual({ status: 'blocked', kind: 'login' });
  });

  it('디렉터로 들어오면 작업자 표시를 지운다', async () => {
    const storage = memory({ [WORKER_MARK]: '1' });
    await resolveSession('/', () => Promise.resolve({ role: 'director', email: 'd@example.com' }), storage);
    expect(await resolveSession('/', unauthorized, storage)).toEqual({ status: 'blocked', kind: 'login' });
  });

  it('주소가 /u/ 이면 초대 링크 만료, /auth/denied 면 들어갈 수 없는 계정이다', async () => {
    expect(await resolveSession('/u/abc', unauthorized, memory())).toEqual({ status: 'blocked', kind: 'expired' });
    expect(await resolveSession('/auth/denied', unauthorized, memory())).toEqual({ status: 'blocked', kind: 'forbidden' });
  });
});
