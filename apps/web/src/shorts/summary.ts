import type { EditDoc } from '../doc/types';
import { personName } from '../people';
import { cuesOf } from './local-ops';

export type DraftCounts = { cuts: number; texts: [string, number][]; music: number; narration: boolean };

function objectParticle(words: string) {
  const code = words.charCodeAt(words.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 === 0 ? '를' : '을';
}

export function draftSentence(by: string, version: number, counts: DraftCounts) {
  const parts = [
    counts.cuts ? `컷 ${counts.cuts}개` : null,
    ...counts.texts.filter(([, lines]) => lines > 0).map(([lang, lines]) => `자막 ${lang} ${lines}줄`),
    counts.music ? `음악 ${counts.music}곡` : null,
    counts.narration ? '내레이션' : null,
  ].filter((part): part is string => part !== null);
  const head = `${personName(by)} 님이 판 ${version}에서`;
  if (!parts.length) return `${head} 고쳤어요`;
  const list = parts.join(', ');
  return `${head} ${list}${objectParticle(list)} 넣었어요`;
}

export const trackKind = (doc: EditDoc, track: string) => doc.audio.tracks[track]?.kind ?? (track === 'narration' ? 'narration' : 'music');

export function countDraft(doc: EditDoc, added: Set<string>): DraftCounts {
  const clips = doc.audio.clips.filter((clip) => added.has(`clip:${clip.id}`));
  return {
    cuts: doc.cuts.filter((cut) => added.has(`cut:${cut.id}`)).length,
    texts: Object.entries(cuesOf(doc)).map(([lang, cues]) => [lang, cues.filter((cue) => added.has(`text:${cue.id}`)).length]),
    music: clips.filter((clip) => trackKind(doc, clip.track) === 'music').length,
    narration: clips.some((clip) => trackKind(doc, clip.track) === 'narration'),
  };
}
