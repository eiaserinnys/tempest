import { useCallback, useEffect, useState } from 'react';
import type { RenderSettings } from '@tempest/contracts';
import { api, ApiError, type RenderSettingsView, type RenderView } from '../api';
import { batchId } from '../doc/batch';
import type { EditDoc } from '../doc/types';
import { useProjectEvents } from '../hooks';

export type Output = { name: string; lang: string; w: number; h: number; preset: 'final' | 'review' };
export type PendingRender = { output: string; lang: string; settings: RenderSettingsView };
export type RenderRequest = { only?: string[]; settings: RenderSettings; rows: PendingRender[] };
export type RendersState = { status: 'loading' | 'error' | 'ready'; renders: RenderView[] };
const POLL_MS = 2000;

export function useRenders(projectId: string) {
  const [state, setState] = useState<RendersState>({ status: 'loading', renders: [] });
  const load = useCallback(async () => {
    try { const { renders } = await api.renders(projectId); setState({ status: 'ready', renders }); }
    catch { setState((old) => (old.status === 'ready' ? old : { status: 'error', renders: [] })); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  const active = state.renders.some((r) => r.status === 'queued' || r.status === 'running');
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [active, load]);
  useProjectEvents([projectId], (event) => { if (event.type === 'job' && event.job.kind === 'render') void load(); });
  return { state, reload: load, retry: () => { setState({ status: 'loading', renders: [] }); void load(); } };
}

export function renderTargets(doc: EditDoc, only?: string[]): { outputs: Output[]; missing: boolean } {
  const all = doc.outputs as Output[];
  const fresh = (name: string): Output => ({ name, lang: name, w: doc.sequence.w, h: doc.sequence.h, preset: 'final' });
  if (only) return { outputs: only.map((name) => all.find((output) => output.name === name) ?? fresh(name)), missing: false };
  const outputs = all.filter((output) => output.preset !== 'review');
  if (outputs.length) return { outputs, missing: false };
  const langs = Object.entries(doc.texts).filter(([, cues]) => cues.length).map(([lang]) => lang);
  return { outputs: (langs.length ? langs : ['KO']).map(fresh), missing: true };
}

export async function startRender(projectId: string, { only, settings }: RenderRequest) {
  if (only) return api.startRender(projectId, only, settings);
  const view = await api.doc(projectId);
  const { outputs, missing } = renderTargets(view.doc);
  if (missing) await api.batch(projectId, { base_version: view.version, batch_id: batchId(), ops: outputs.map(({ name, lang }) => ({ op: 'output.upsert', args: { name, lang, preset: 'final' } })) });
  return api.startRender(projectId, outputs.map((output) => output.name), settings);
}

export function startFailure(error: unknown) {
  if (error instanceof ApiError && error.status === 409 && Array.isArray(error.body.media)) return '아직 처리 중인 미디어가 있어 렌더를 걸지 못했어요';
  return '렌더를 걸지 못했어요';
}

export function leftLabel(render: RenderView, now = Date.now()) {
  if (render.progress <= 0) return '기다리는 중';
  const elapsed = (now - Date.parse(render.created_at)) / 1000;
  const minutes = Math.ceil(((elapsed * (1 - render.progress)) / render.progress) / 60);
  return minutes <= 1 ? '1분 안에 끝나요' : `약 ${minutes}분 남음`;
}

export function spent(seconds: number) {
  const m = Math.floor(seconds / 60); const s = Math.round(seconds % 60);
  return m ? `${m}분 ${s}초 걸림` : `${s}초 걸림`;
}

export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
