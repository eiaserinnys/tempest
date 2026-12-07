import { useEffect, useRef, type ReactNode } from 'react';
import './modal.css';

export function Modal({ label, onClose, wide, keepOnOutside, children }: { label: string; onClose: () => void; wide?: boolean; keepOnOutside?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.current!.open) dialog.current!.showModal();
    return () => opener?.focus();
  }, []);
  return (
    <dialog
      ref={dialog} className={wide ? 'modal wide' : 'modal'} aria-label={label} onClose={onClose}
      onPointerDown={(event) => { pressedOutside.current = event.target === event.currentTarget; }}
      onClick={(event) => { if (!keepOnOutside && pressedOutside.current && event.target === event.currentTarget) dialog.current!.close(); }}
    >
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
