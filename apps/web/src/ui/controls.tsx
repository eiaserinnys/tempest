import type { ReactNode } from 'react';
import { BackIcon, CheckIcon, CloseIcon, NextIcon, VolumeIcon, VolumeOffIcon, WarnIcon } from '../icons';
import type { Notice } from '../doc/types';
import { personName, usePeople } from '../people';

export function Check({ checked, onChange, children, count }: { checked: boolean; onChange: (next: boolean) => void; children: ReactNode; count?: number }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} className="check-row" onClick={() => onChange(!checked)}>
      <span className={checked ? 'box on' : 'box'} aria-hidden="true">{checked && <CheckIcon />}</span>
      <span className="grow row">{children}</span>
      {count !== undefined && <span className="meta">{count}</span>}
    </button>
  );
}

export function Switch({ checked, onChange, label, bare, disabled, title }: { checked: boolean; onChange: (next: boolean) => void; label: string; bare?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={bare ? label : undefined} className={bare ? 'switch-row bare' : 'switch-row'} disabled={disabled} title={title} onClick={() => onChange(!checked)}>
      {!bare && <span className="grow">{label}</span>}
      <span className={checked ? 'switch on' : 'switch'} aria-hidden="true"><i /></span>
    </button>
  );
}

export function SoundButton({ muted, onChange }: { muted: boolean; onChange: (muted: boolean) => void }) {
  const name = muted ? '소리 켜기' : '소리 끄기';
  return <button type="button" className="ibtn solid stage-sound" aria-label={name} title={name} onClick={() => onChange(!muted)}>{muted ? <VolumeOffIcon /> : <VolumeIcon />}</button>;
}

export function Person({ by }: { by: string }) {
  usePeople();
  const name = personName(by);
  return <span className="person"><span className={by.startsWith('agent') ? 'av agent' : 'av'} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span><span className="ell">{name}</span></span>;
}


type Shown = Omit<Notice, 'text'> & { text: ReactNode };
const calm = (notice: Shown) => notice.kind === 'agent' || notice.kind === 'info';

export function NoticeBar({ notice, onClose, children }: { notice: Shown | null; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="toast-anchor" role="status">
      {notice && (
        <div className={calm(notice) ? 'toast agent' : 'toast'}>
          {!calm(notice) && <WarnIcon />}
          <span className="grow selectable">{notice.text}</span>
          {children}
          <button type="button" className="ibtn" aria-label="알림 닫기" title="닫기" onClick={onClose}><CloseIcon /></button>
        </div>
      )}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Stepper({ value, less, more, onStep, disabled }: { value: ReactNode; less: string; more: string; onStep: (step: number) => void; disabled?: boolean }) {
  return (
    <span className="stepper">
      <button type="button" className="ibtn sm" aria-label={less} title={less} disabled={disabled} onClick={(e) => onStep(e.shiftKey ? -10 : -1)}><BackIcon /></button>
      <span className="step-v" aria-live="polite">{value}</span>
      <button type="button" className="ibtn sm" aria-label={more} title={more} disabled={disabled} onClick={(e) => onStep(e.shiftKey ? 10 : 1)}><NextIcon /></button>
    </span>
  );
}
