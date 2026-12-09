import type { EditDoc } from '../doc/types';
import { MusicIcon, VideoIcon } from '../icons';
import { Picker } from '../ui/picker';
import { elementOf, trackMove, type TrackKey } from './element-kinds';
import { audioLabel, videoLabel } from './track-rows';

const label = (track: TrackKey) => (typeof track === 'number' ? videoLabel(track) : audioLabel(track));

type Props = { doc: EditDoc; id: string; canEdit: boolean; onPick: (track: TrackKey) => void };

export function TrackPick({ doc, id, canEdit, onPick }: Props) {
  const element = elementOf(doc, id);
  if (!element) return null;
  if (!canEdit) return <>{label(element.track)}</>;
  return (
    <Picker listLabel="트랙" buttonLabel={`트랙 ${label(element.track)}`} icon={element.lane === 'audio' ? <MusicIcon /> : <VideoIcon />} value={String(element.track)} floatBelow
      options={element.tracks.map((track) => ({ id: String(track), disabled: track !== element.track && !trackMove(doc, id, track), content: <span className="grow ell">{label(track)}</span> }))}
      onChange={(value) => { const track = element.tracks.find((other) => String(other) === value); if (track !== undefined && track !== element.track) onPick(track); }} />
  );
}
