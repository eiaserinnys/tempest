import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import type { EditDoc, Op } from '../doc/types';
import { CaptionPanel } from '../shorts/captions';
import { cuesOf } from '../shorts/local-ops';

type CuePick = { id: string; focus: boolean };
type Input = { doc: EditDoc; selected: string | null; inSource: boolean; enter: () => void; lang: string; onLang: (lang: string) => void; edit: (ops: Op[]) => void };

export function useCaptionMode({ doc, selected, inSource, enter, lang, onLang, edit }: Input) {
  const [wanted, setWanted] = useState(false);
  const [picked, setPicked] = useState<CuePick | null>(null);
  const [removed, setRemoved] = useState<{ lang: string; start: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const entering = useRef(false);
  const open = wanted && !selected && !inSource;
  const cue = open && picked ? cuesOf(doc)[lang]?.find((other) => other.id === picked.id) ?? null : null;

  const show = (cueLang: string, pick: CuePick | null) => { enter(); onLang(cueLang); setPicked(pick); setWanted(true); };
  const close = useCallback(() => { setWanted(false); setPicked(null); }, []);
  const toggle = () => { if (open) { close(); return; } entering.current = true; show(lang, null); };
  const dismiss = () => { close(); button.current?.focus(); };
  const remove = () => {
    if (!cue) return;
    setRemoved({ lang, start: cue.seq_in });
    setPicked(null);
    edit([{ op: 'text.remove', target_id: cue.id, args: {} }]);
  };

  useEffect(() => { if (selected) close(); }, [selected, close]);
  useEffect(() => {
    if (open && entering.current) panel.current?.querySelector<HTMLElement>('[role=radio][aria-checked=true]')?.focus();
    entering.current = false;
  }, [open]);
  useEffect(() => {
    if (!removed) return;
    const nearest = [...document.querySelectorAll<HTMLElement>(`.tl-lane[data-lang="${removed.lang}"] button[data-start]`)]
      .sort((a, b) => Math.abs(Number(a.dataset.start) - removed.start) - Math.abs(Number(b.dataset.start) - removed.start))[0];
    (nearest ?? button.current)?.focus();
    setRemoved(null);
  }, [removed, doc]);

  return { open, picked: open ? picked : null, cue, button, panel, show, toggle, dismiss, remove };
}

type InspectorProps = Omit<ComponentProps<typeof CaptionPanel>, 'selected' | 'focus' | 'marks'> & { mode: ReturnType<typeof useCaptionMode> };
const noMarks = () => '';

export function CaptionInspector({ mode, ...panel }: InspectorProps) {
  return (
    <aside ref={mode.panel} className="panel insp" aria-label="자막">
      <div className="insp-head"><h2 className="panel-title">자막</h2></div>
      <CaptionPanel {...panel} selected={mode.picked?.id ?? null} focus={mode.picked?.focus ?? false} marks={noMarks} />
    </aside>
  );
}
