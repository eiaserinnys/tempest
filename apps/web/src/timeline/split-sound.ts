import { audioTrackNames } from '../../../../packages/edit-doc/src/tracks';
import type { Cut, Edit, EditDoc, Op } from '../doc/types';
import { cutClip } from './clip-sound';
import { newId, setAudio } from './ops';
import { syncSounds } from './sync-sound';

function freeTrack(doc: EditDoc, cut: Cut) {
  const covers = (from: number, to: number) => from < cut.seq_out && to > cut.seq_in;
  return audioTrackNames(doc).find((name) => {
    const track = doc.audio.tracks[name];
    return track !== undefined && track.kind !== 'music' && !track.level_db
      && !doc.audio.clips.some((clip) => clip.track === name && covers(clip.seq_in, clip.seq_out))
      && !doc.audio.mutes.some((mute) => mute.track === name && covers(mute.from, mute.to));
  });
}

function newTrackName(doc: EditDoc) {
  const names = audioTrackNames(doc);
  let number = 1;
  while (names.includes(`A${number}`)) number += 1;
  return `A${number}`;
}

export function splitSound(cutId: string): Edit {
  const id = newId('a');
  return (doc: EditDoc): Op[] | null => {
    const cut = doc.cuts.find((other) => other.id === cutId);
    if (!cut?.audio || syncSounds(cut, doc.audio.clips, doc.sequence.fps).length) return null;
    const free = freeTrack(doc, cut);
    const track = free ?? newTrackName(doc);
    return [
      ...(free ? [] : [{ op: 'audio.add_track', args: { track } }]),
      { op: 'audio.add_clip', args: { id, track, ...cutClip(cut, cut.audio.level_db) } },
      setAudio(cut, null),
    ];
  };
}
