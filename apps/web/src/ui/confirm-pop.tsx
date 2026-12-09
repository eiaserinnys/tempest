import { useEffect, useRef, useState, type ReactNode } from 'react';

export function useConfirmPop() {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); opener.current?.focus(); };
  return { open, setOpen, close, opener };
}
export type ConfirmPopControl = ReturnType<typeof useConfirmPop>;

export function Announce({ text }: { text: string | false }) {
  return <span className="sr-only" role="status" aria-live="polite">{text}</span>;
}

export function ConfirmPop({ control, label, focusKey, action, children }: { control: ConfirmPopControl; label: string; focusKey: unknown; action: ReactNode; children: ReactNode }) {
  const { opener, close, setOpen } = control;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLButtonElement>('.btn:last-child')?.focus(); }, [focusKey]);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node) && !opener.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    const trigger = opener.current;
    document.addEventListener('pointerdown', outside);
    trigger?.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); trigger?.removeEventListener('keydown', escape); };
  }, [opener, setOpen, close]);
  return (
    <div ref={box} className="pop download-confirm" role="dialog" aria-label={label} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
      {children}
      <div className="row pop-foot">
        <span className="sp" />
        <button type="button" className="btn" onClick={close}>취소</button>
        {action}
      </div>
    </div>
  );
}
