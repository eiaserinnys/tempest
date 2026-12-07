import { useCallback, useMemo, useRef, useState } from 'react';
import type { Edit, EditDoc, Op, Outcome } from '../doc/types';
import { applyLocal, revOf } from '../shorts/local-ops';

export function useTextEdits(stored: EditDoc, commit: (edit: Edit) => Promise<Outcome>) {
  const [pending, setPending] = useState<Op[][]>([]);
  const queue = useRef<Op[][]>([]);
  const running = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(commit);
  latest.current = commit;

  const edit = useCallback((ops: Op[]) => {
    queue.current = [...queue.current, ops];
    setPending(queue.current);
    running.current = running.current.then(async () => {
      const next = queue.current[0];
      if (!next) return;
      const outcome = await latest.current((doc) => next.map((op) => ({ ...op, expected_rev: revOf(doc, op) })));
      queue.current = outcome === 'ok' ? queue.current.slice(1) : [];
      setPending(queue.current);
    });
  }, []);
  const settled = useCallback(() => running.current, []);
  const view = useMemo(() => applyLocal(stored, pending.flat()), [stored, pending]);
  return { view, edit, settled };
}
