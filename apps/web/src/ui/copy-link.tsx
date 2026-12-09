import type { ReactNode } from 'react';
import { CheckIcon } from '../icons';
import { useCopy } from './use-copy';

export function CopyLink({ url, children }: { url: string; children?: ReactNode }) {
  const { copied, copy } = useCopy();
  return (
    <div className="row">
      <span className="input grow"><span className="ell selectable">{url}</span></span>
      <button type="button" className="btn" onClick={() => copy(url)}>
        <span className="swap">
          <span className={copied ? 'off' : undefined}>링크 복사</span>
          <span className={copied ? undefined : 'off'}><CheckIcon />복사했어요</span>
        </span>
      </button>
      {children}
    </div>
  );
}
