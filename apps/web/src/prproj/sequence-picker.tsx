import type { PrprojSequence } from '../api';
import { clock } from '../doc/time';
import { SequenceIcon } from '../icons';
import { Picker } from '../ui/picker';
import { planOf } from './model';

type Props = { sequences: PrprojSequence[]; tps: number; value: string; onChange: (id: string) => void };

function Summary({ sequence, tps }: { sequence: PrprojSequence; tps: number }) {
  const plan = planOf(sequence, tps, new Set());
  return <><span className="grow ell">{sequence.name}</span><span className="meta picker-n">컷 {plan.cuts}<span className="sep" aria-hidden="true" />{clock(plan.seconds, 2)}</span></>;
}

export function SequencePicker({ sequences, tps, value, onChange }: Props) {
  const current = sequences.find((s) => s.id === value) ?? sequences[0];
  return <Picker className="seq-pick" listLabel="시퀀스" buttonLabel={`시퀀스 ${current.name}`} icon={<SequenceIcon />} value={current.id} onChange={onChange}
    options={sequences.map((s) => ({ id: s.id, content: <Summary sequence={s} tps={tps} /> }))} />;
}
