import { useEffect, useRef, useState } from 'react';

type Props = { label: string; initial: string; onSave: (value: string) => Promise<void>; onDone: () => void };

export function InlineEdit({ label, initial, onSave, onDone }: Props) {
  const [value, setValue] = useState(initial);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const finish = () => { settled.current = true; onDone(); };
  const save = async () => {
    if (settled.current) return;
    const trimmed = value.trim();
    if (!trimmed || trimmed === initial) return finish();
    settled.current = true;
    try { await onSave(trimmed); onDone(); } catch { settled.current = false; setFailed(true); }
  };
  return (
    <span className="inline-edit">
      <input
        ref={input}
        className={failed ? 'input invalid' : 'input'}
        aria-label={label}
        aria-invalid={failed || undefined}
        value={value}
        onChange={(event) => { setValue(event.target.value); setFailed(false); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void save(); }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(); }
        }}
        onBlur={() => void save()}
      />
      {failed && <span className="meta err-text selectable" role="alert">저장하지 못했어요</span>}
    </span>
  );
}

export function useRestoringFocus(editing: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const was = useRef(editing);
  useEffect(() => {
    if (was.current && !editing && (!document.activeElement || document.activeElement === document.body)) ref.current?.focus();
    was.current = editing;
  }, [editing]);
  return ref;
}
