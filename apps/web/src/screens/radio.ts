import { useRef, type KeyboardEvent } from 'react';

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function useRadioGroup<T extends string>(options: readonly T[], value: T, onChange: (next: T) => void) {
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  return (key: T) => ({
    role: 'radio',
    'aria-checked': key === value,
    tabIndex: key === value ? 0 : -1,
    ref: (button: HTMLButtonElement | null) => { if (button) buttons.current.set(key, button); else buttons.current.delete(key); },
    onClick: () => onChange(key),
    onKeyDown: (event: KeyboardEvent) => {
      const step = STEPS[event.key];
      if (!step) return;
      event.preventDefault();
      const next = options[(options.indexOf(key) + step + options.length) % options.length];
      onChange(next);
      buttons.current.get(next)?.focus();
    },
  });
}
