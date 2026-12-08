import type { Selection } from '@tempest/contracts';
import { useEffect, useMemo } from 'react';
import { api } from '../api';

const DELAY_MS = 400;
type Timers = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const browserTimers: Timers = { set: (run, ms) => window.setTimeout(run, ms), clear: (handle) => window.clearTimeout(handle as number) };

const keyOf = ({ view, frame, item, cue }: Selection, playing: boolean) => JSON.stringify([view, playing ? null : frame, item, cue]);

export function selectionReporter(send: (selection: Selection) => Promise<unknown>, timers: Timers) {
  let latest: Selection;
  let tried: Selection | null = null;
  let sent: Selection | null = null;
  let waiting: string | null = null;
  let handle: unknown;

  const cancel = () => { timers.clear(handle); waiting = null; };
  const flush = () => {
    const value = latest;
    waiting = null; tried = value; sent = value;
    send(value).catch(() => { if (sent === value) sent = null; });
  };
  const report = (selection: Selection, playing: boolean) => {
    latest = selection;
    const key = keyOf(selection, playing);
    if (key === waiting) return;
    cancel();
    const before = playing ? tried : sent;
    if (before && key === keyOf(before, playing)) return;
    waiting = key;
    handle = timers.set(flush, DELAY_MS);
  };
  return { report, cancel };
}

export function useSelectionReport(projectId: string, selection: Selection, playing: boolean) {
  const reporter = useMemo(() => selectionReporter((value) => api.setSelection(projectId, value), browserTimers), [projectId]);
  useEffect(() => reporter.cancel, [reporter]);
  const value = JSON.stringify(selection);
  useEffect(() => reporter.report(selection, playing), [reporter, value, playing]);
}
