import { useState, type ReactNode } from 'react';
import { CheckIcon } from '../icons';

export function CopyLink({ url, children }: { url: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard?.writeText(url).then(() => setCopied(true), () => setCopied(false)); };
  return (
    <div className="row">
      <span className="input grow"><span className="ell selectable">{url}</span></span>
      <button type="button" className="btn" onClick={copy}>{copied ? <CheckIcon /> : null}{copied ? '복사했어요' : '링크 복사'}</button>
      {children}
    </div>
  );
}
