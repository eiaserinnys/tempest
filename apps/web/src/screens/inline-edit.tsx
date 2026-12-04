import { useEffect, useRef, useState } from 'react';

type Props = { label: string; initial: string; onSave: (value: string) => Promise<void>; onDone: () => void };

export function InlineEdit({ label, initial, onSave, onDone }: Props) {
  const [value, setValue] = useState(initial);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const save = async () => {
    const trimmed = value.trim();
    if (!trimmed || trimmed === initial) return onDone();
    try { await onSave(trimmed); onDone(); } catch { setFailed(true); }
  };
  return (
    <input
      ref={input}
      className={failed ? 'input inline-edit invalid' : 'input inline-edit'}
      aria-label={label}
      aria-invalid={failed || undefined}
      value={value}
      onChange={(event) => { setValue(event.target.value); setFailed(false); }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); void save(); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDone(); }
      }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onDone(); }}
    />
  );
}

export function useRestoringFocus(editing: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const was = useRef(editing);
  useEffect(() => {
    if (was.current && !editing) ref.current?.focus();
    was.current = editing;
  }, [editing]);
  return ref;
}
