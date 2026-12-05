import { useEffect, useState, type ReactNode } from 'react';
import { CheckIcon } from '../icons';

const COPIED_MS = 2000;
let clearShown = () => {};

export function CopyLink({ url, children }: { url: string; children?: ReactNode }) {
  const [copiedAt, setCopiedAt] = useState<number | null>(null);
  const copied = copiedAt !== null;
  const show = () => {
    clearShown();
    clearShown = () => setCopiedAt(null);
    setCopiedAt(Date.now());
  };
  const copy = () => { void navigator.clipboard?.writeText(url).then(show, () => setCopiedAt(null)); };
  useEffect(() => {
    if (copiedAt === null) return;
    const timer = window.setTimeout(() => setCopiedAt(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copiedAt]);
  return (
    <div className="row">
      <span className="input grow"><span className="ell selectable">{url}</span></span>
      <button type="button" className="btn" onClick={copy}>
        <span className="swap">
          <span className={copied ? 'off' : undefined}>링크 복사</span>
          <span className={copied ? undefined : 'off'}><CheckIcon />복사했어요</span>
        </span>
      </button>
      {children}
    </div>
  );
}
