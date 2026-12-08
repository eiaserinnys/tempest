import { useMemo } from 'react';
import type { AudioClip, Cut, Rational } from '../doc/types';
import { VolumeIcon, VolumeOffIcon } from '../icons';
import { cutClip } from './clip-sound';
import { syncSounds } from './sync-sound';
import type { PeakMap } from './waveform';
import { Waveform } from './waveform-canvas';

type Props = { cut: Cut; clips: AudioClip[]; voiced: boolean; map: PeakMap | undefined; fps: Rational; pxPerFrame: number; from: number; to: number };

export function CutSound({ cut, clips, voiced, map, fps, pxPerFrame, from, to }: Props) {
  const on = Boolean(cut.audio);
  const wave = useMemo(() => ({ id: cut.id, rev: cut.rev, track: '', ...cutClip(cut, 0) }), [cut]);
  const handedOver = useMemo(() => !on && syncSounds(cut, clips, fps).length > 0, [on, cut, clips, fps]);
  if (!voiced || handedOver) return null;
  return (
    <>
      {on && map && <Waveform clip={wave} fps={fps} map={map} pxPerFrame={pxPerFrame} from={from} to={to} />}
      <span className="cut-sound" role="img" aria-label={on ? '원본 소리 켜짐' : '원본 소리 꺼짐'}>{on ? <VolumeIcon /> : <VolumeOffIcon />}</span>
    </>
  );
}
