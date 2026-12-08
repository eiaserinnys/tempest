import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PRESET_MAX_KBPS, scaledSize, type RenderSettings } from '@tempest/contracts';
import type { RenderSettingsView } from '../api';
import type { DocView } from '../doc/types';
import { LoadError } from '../screens/projects';
import { halfRate, rateLabel, sameRate } from '../screens/rates';
import { Modal } from '../ui/modal';
import { Picker } from '../ui/picker';
import { renderTargets, type RenderRequest } from './data';
import './final.css';

const TITLE = '렌더 설정';
const SIZE = '해상도';
const RATE = '프레임레이트';
const CAP = '최대 비트레이트';
const SIDES = [2160, 1440, 1080, 720, 540];
const CAPS = [40000, 18000, 10000, 6000, 3000];

export const mbps = (kbps: number) => `${kbps / 1000} Mbps`;

type Doc = { state: { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: DocView }; retry: () => void };
type Props = { only?: string[]; recorded?: RenderSettingsView; onClose: () => void; onStart: (request: RenderRequest) => void };

export function RenderSettingsDialog({ doc, ...form }: Props & { doc: Doc }) {
  return (
    <Modal label={TITLE} onClose={form.onClose}>
      <h2 className="modal-head">{TITLE}</h2>
      {doc.state.status === 'ready'
        ? <SettingsForm view={doc.state.value} {...form} />
        : (
          <>
            {doc.state.status === 'loading'
              ? [SIZE, RATE, CAP].map((label) => <div key={label} className="set-row" aria-busy="true"><span className="section-label">{label}</span><span className="skeleton set-bone" /></div>)
              : <LoadError message="프로젝트 설정을 불러오지 못했어요" onRetry={doc.retry} />}
            <div className="modal-foot"><button type="button" className="btn ghost" onClick={form.onClose}>취소</button></div>
          </>
        )}
    </Modal>
  );
}

function SettingsForm({ view, only, recorded, onClose, onStart }: Props & { view: DocView }) {
  const { sequence } = view.doc;
  const { outputs } = renderTargets(view.doc, only);
  const [first] = outputs;
  const own = { side: Math.min(first.w, first.h), fps: sequence.out_fps ?? sequence.fps, kbps: PRESET_MAX_KBPS[first.preset] };
  const initial = recorded ? { side: Math.min(recorded.w, recorded.h), fps: recorded.fps, kbps: recorded.max_bitrate_kbps ?? own.kbps } : own;
  const [picked, setPicked] = useState(initial);
  const top = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.querySelector('button')?.focus(); }, []);

  const sides = [...new Set([...SIDES, own.side, initial.side])].sort((a, b) => b - a);
  const rates = [sequence.fps, halfRate(sequence.fps), own.fps, initial.fps].filter((rate, at, all) => all.findIndex((other) => sameRate(other, rate)) === at);
  const caps = [...new Set([...CAPS, initial.kbps])].sort((a, b) => b - a);
  const size = (side: number) => { const { w, h } = scaledSize(first.w, first.h, side); return `${w}×${h}`; };
  const named = (name: string, note?: string): ReactNode => <><span className="grow">{name}</span>{note && <span className="picker-n meta">{note}</span>}</>;

  const row = (label: string, value: string, spoken: string, options: { id: string; content: ReactNode }[], onChange: (id: string) => void) => (
    <div ref={label === SIZE ? top : undefined} className="set-row">
      <span className="section-label" aria-hidden="true">{label}</span>
      <Picker className="render-pick" listLabel={label} buttonLabel={`${label} ${spoken}`} icon={null} value={value} options={options} onChange={onChange} floatAbove={foot} />
    </div>
  );
  const start = () => {
    const settings: RenderSettings = {
      ...(picked.side !== own.side && { short_side: picked.side }),
      ...(!sameRate(picked.fps, own.fps) && { fps: picked.fps }),
      ...(picked.kbps !== own.kbps && { max_bitrate_kbps: picked.kbps }),
    };
    onStart({
      only, settings,
      rows: outputs.map((output) => ({
        output: output.name, lang: output.lang,
        settings: { ...scaledSize(output.w, output.h, settings.short_side), fps: picked.fps, max_bitrate_kbps: settings.max_bitrate_kbps ?? PRESET_MAX_KBPS[output.preset] },
      })),
    });
  };

  return (
    <>
      {row(SIZE, String(picked.side), `${picked.side}p ${size(picked.side)}`, sides.map((side) => ({ id: String(side), content: named(`${side}p`, size(side)) })),
        (id) => setPicked({ ...picked, side: Number(id) }))}
      {row(RATE, rateLabel(picked.fps), rateLabel(picked.fps), rates.map((rate) => ({ id: rateLabel(rate), content: named(rateLabel(rate)) })),
        (id) => setPicked({ ...picked, fps: rates.find((rate) => rateLabel(rate) === id)! }))}
      {row(CAP, String(picked.kbps), mbps(picked.kbps), caps.map((kbps) => ({ id: String(kbps), content: named(mbps(kbps)) })),
        (id) => setPicked({ ...picked, kbps: Number(id) }))}
      <div ref={foot} className="modal-foot">
        <button type="button" className="btn ghost" onClick={onClose}>취소</button>
        <button type="button" className="btn primary" onClick={start}>렌더</button>
      </div>
    </>
  );
}
