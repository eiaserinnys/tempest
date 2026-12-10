import type { DocOpArgs } from '@tempest/contracts';
import { slateSpans } from './cells.js';
import { OpError, type Handler } from './context.js';
import { audioTrackNames, freeAudioTrackName, videoTrackCount } from './tracks.js';

export type TrackOpName = 'track.add_video' | 'track.move_video' | 'track.remove_video' | 'audio.add_track' | 'audio.move_track' | 'audio.remove_track';

export const trackHandlers: { [N in TrackOpName]: Handler<DocOpArgs<N>> } = {
  'track.add_video': (doc) => { doc.video_tracks = videoTrackCount(doc) + 1; },
  'track.move_video': (doc, args) => {
    const top = videoTrackCount(doc);
    const other = args.direction === 'up' ? args.track + 1 : args.track - 1;
    if (args.track > top || other < 1 || other > top) throw new OpError(`V${args.track} cannot move ${args.direction}`);
    const items = [...doc.cuts, ...doc.cells];
    if (Math.min(args.track, other) === 1) {
      const slates = slateSpans(doc);
      const hit = items.find((item) => item.track === 2 && slates.some((slate) => slate.start < item.seq_out && slate.end > item.seq_in));
      if (hit) throw new OpError(`a slate on V1 overlaps ${hit.id}`);
    }
    for (const item of items) {
      if (item.track === args.track) item.track = other;
      else if (item.track === other) item.track = args.track;
    }
    doc.video_tracks = Math.max(doc.video_tracks ?? 1, top);
  },
  'track.remove_video': (doc, args) => {
    const top = videoTrackCount(doc);
    if (top <= 1) throw new OpError('cannot remove the last video track');
    if (args.track > top) throw new OpError(`video track not found: V${args.track}`);
    doc.cuts = doc.cuts.filter((cut) => (cut.track ?? 1) !== args.track).map((cut) => ((cut.track ?? 1) > args.track ? { ...cut, track: (cut.track ?? 1) - 1 } : cut));
    doc.cells = doc.cells.filter((cell) => cell.track !== args.track).map((cell) => (cell.track > args.track ? { ...cell, track: cell.track - 1 } : cell));
    if (args.track === 1) doc.slates = [];
    doc.video_tracks = top - 1;
  },
  'audio.add_track': (doc, args) => {
    const names = audioTrackNames(doc);
    if (args.track !== undefined && names.includes(args.track)) throw new OpError(`audio track already exists: ${args.track}`);
    const track = args.track ?? freeAudioTrackName(names);
    if (!Object.keys(doc.audio.tracks).length && !doc.audio.clips.length) doc.audio.tracks.music = { kind: 'music', level_db: 0 };
    doc.audio.tracks[track] = { kind: args.kind ?? 'sfx', level_db: 0 };
    doc.audio.order = [...names, track];
    return { id: track };
  },
  'audio.move_track': (doc, args) => {
    const order = audioTrackNames(doc);
    const from = order.indexOf(args.track);
    if (from < 0) throw new OpError(`audio track not found: ${args.track}`);
    const to = args.direction === 'up' ? from - 1 : from + 1;
    if (to < 0 || to >= order.length) throw new OpError(`${args.track} cannot move ${args.direction}`);
    [order[from], order[to]] = [order[to], order[from]];
    doc.audio.order = order;
  },
  'audio.remove_track': (doc, args) => {
    const names = audioTrackNames(doc);
    if (names.length <= 1) throw new OpError('cannot remove the last audio track');
    if (!names.includes(args.name)) throw new OpError(`audio track not found: ${args.name}`);
    doc.audio.clips = doc.audio.clips.filter((clip) => clip.track !== args.name);
    doc.audio.mutes = doc.audio.mutes.filter((mute) => mute.track !== args.name);
    delete doc.audio.tracks[args.name];
    if (doc.audio.order) doc.audio.order = doc.audio.order.filter((name) => name !== args.name);
  },
};
