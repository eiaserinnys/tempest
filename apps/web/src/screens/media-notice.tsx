import type { ReactNode } from 'react';
import { ApiError } from '../api';
import type { Notice } from '../doc/types';

type Phrase = (string | { name: string })[];
export type Origin = { mediaId: string; slot: number };
export type Toast = Origin & { notice: { kind: Notice['kind']; text: ReactNode }; action?: { label: string; run: () => void; focus?: boolean } };

export function phrases(...groups: Phrase[]) {
  return (
    <span className="phrases">
      {groups.map((group, at) => (
        <span key={at} className="phrase">
          {group.map((part, index) => (typeof part === 'string' ? <span key={index}>{part}</span> : <span key={index} className="ell">{part.name}</span>))}
        </span>
      ))}
    </span>
  );
}

export const failedToast = (origin: Origin, text: ReactNode, retry?: () => void): Toast => ({ ...origin, notice: { kind: 'failed', text }, action: retry && { label: '다시 시도', run: retry } });

export function trashFailure(origin: Origin, error: unknown, retry: () => void): Toast {
  if (error instanceof ApiError && error.status === 409 && Array.isArray(error.body.projects)) return failedToast(origin, phrases([{ name: (error.body.projects as string[]).join(', ') }, '에서 쓰는 파일이라'], ['지울 수 없어요']));
  if (error instanceof ApiError && error.status === 403) return failedToast(origin, '내가 올린 파일만 지울 수 있어요');
  return failedToast(origin, '지우지 못했어요', retry);
}
