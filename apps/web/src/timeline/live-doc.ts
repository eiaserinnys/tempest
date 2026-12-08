import type { OpContext } from '@tempest/edit-doc';
import { useCallback, useMemo, useState } from 'react';
import { applyToDoc } from '../doc/pending';
import type { Edit, EditDoc } from '../doc/types';

function preview(stored: EditDoc, edit: Edit, context: OpContext) {
  const ops = typeof edit === 'function' ? edit(stored, { amount: 0, presses: 1 }) : edit;
  if (!ops?.length) return stored;
  try { return applyToDoc(stored, ops, context); } catch { return stored; }
}

export function useLiveDoc(stored: EditDoc, context: OpContext): [EditDoc, (edit: Edit | null) => void] {
  const [live, setLive] = useState<{ edit: Edit } | null>(null);
  const doc = useMemo(() => (live ? preview(stored, live.edit, context) : stored), [stored, live, context]);
  const show = useCallback((edit: Edit | null) => setLive(edit === null ? null : { edit }), []);
  return [doc, show];
}
