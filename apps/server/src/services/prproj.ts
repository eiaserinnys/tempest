import { randomUUID } from 'node:crypto';
import { PRPROJ_PARSER_VERSION, type EditDoc, type JobResult, type Op } from '@tempest/contracts';
import { PRPROJ_AUDIO_PREFIX, PRPROJ_CUE_PREFIX, rat, titleCues, type FontMetrics } from '@tempest/edit-doc';
import { z } from 'zod';
import type { Principal } from '../auth.js';
import type { Database } from '../db.js';
import { HttpError, writers, type Services } from './context.js';
import { findProject, loadDoc, newBatchId } from './doc-store.js';
import { applyBatch } from './docs.js';
import { findFont, projectFonts, type ProjectFont } from './fonts.js';
import { enqueue, latestJob, notifyJob } from './jobs-queue.js';
import { ok, operation } from './operation.js';
import { visibleMedia } from './visibility.js';

type Parse = JobResult<'prproj_parse'>;
type Sequence = Parse['sequences'][number];
type Track = Sequence['tracks'][number];
type Clip = Track['clips'][number];
type Candidate = { media_id: string; name: string; project_id: string; duration: number | null };
type MapRow = { ref_id: string; media_id: string | null; how: string | null };
type PrprojMedia = { id: string; project_id: string; uploaded_by: string; kind: string };

const id = z.string().min(1);
const trackName = (track: Track) => `${track.kind === 'video' ? 'V' : 'A'}${track.index}`;
const refKey = (clip: Clip) => clip.ref_id ?? clip.name;
const TRIM_LIMIT_SECONDS = 1;
const MEASURE_EPSILON = 1e-9;
const SHAPE_EPSILON = 1e-4;
const LAYERS_PER_TRACK = 100;
const BUNDLED_FALLBACK_FONT: FontMetrics = { units_per_em: 2048, win_ascent: 1950, win_descent: 494 };
const floorTime = (value: number) => rat(Math.floor(value * 1_000_000), 1_000_000);

function* importedClips(sequence: Sequence, exclude: Set<string>) {
  for (const track of sequence.tracks) {
    if (track.muted || exclude.has(trackName(track))) continue;
    for (const clip of track.clips) if (!clip.disabled) yield { track, clip };
  }
}

function parseAgain(services: Services, mediaId: string) {
  const { db, now } = services;
  const status = latestJob(db, mediaId, 'prproj_parse')?.status;
  if (status === 'queued' || status === 'running') return;
  notifyJob(services, enqueue(db, now(), 'prproj_parse', mediaId, null));
}

function parsed(services: Services, mediaId: string) {
  const row = services.db.prepare('SELECT result FROM prproj_parses WHERE media_id = ?').get(mediaId) as { result: string } | undefined;
  if (!row) throw new HttpError(409, { error: '.prproj is not parsed yet' });
  const parse = JSON.parse(row.result) as Parse;
  if ((parse.parser_version ?? 0) < PRPROJ_PARSER_VERSION) {
    parseAgain(services, mediaId);
    throw new HttpError(409, { error: 'Premiere 파일을 새 방식으로 다시 읽는 중입니다. 잠시 뒤 다시 시도해 주세요' });
  }
  return parse;
}
function sequenceOf(parse: Parse, key: string) {
  const sequence = parse.sequences.find((item) => item.id === key) ?? parse.sequences.find((item) => item.name === key);
  if (!sequence) throw new HttpError(404, { error: `Sequence not found: ${key}` });
  return sequence;
}

function candidates(db: Database, prproj: PrprojMedia, name: string): Candidate[] {
  const rows = db.prepare(`SELECT m.id, m.name, m.project_id, json_extract(m.probe, '$.duration') AS duration FROM media m JOIN projects p ON p.id = m.project_id
    WHERE p.category_id = (SELECT category_id FROM projects WHERE id = ?) AND m.kind != 'prproj' AND m.trashed_at IS NULL AND lower(m.name) = lower(?) ORDER BY m.rowid`).all(prproj.project_id, name) as { id: string; name: string; project_id: string; duration: number | null }[];
  return rows.map((row) => ({ media_id: row.id, name: row.name, project_id: row.project_id, duration: row.duration }));
}

export function mapSequence(db: Database, prproj: PrprojMedia, parse: Parse, sequence: Sequence, exclude: Set<string>) {
  const fileClips = new Map<string, Clip[]>(); const generated = new Map<string, { ref_id: string; name: string; clips: number }>();
  const titleFonts = new Set<string>();
  for (const { clip } of importedClips(sequence, exclude)) {
    const key = refKey(clip);
    if (clip.texts?.length) { for (const title of clip.texts) titleFonts.add(title.font); continue; }
    if (clip.ref_kind === 'file') fileClips.set(key, [...(fileClips.get(key) ?? []), clip]);
    else generated.set(key, { ref_id: key, name: clip.name, clips: (generated.get(key)?.clips ?? 0) + 1 });
  }
  const refs = new Map(parse.refs.map((ref) => [ref.ref_id, ref]));
  const stored = new Map((db.prepare('SELECT ref_id, media_id, how FROM prproj_maps WHERE prproj_id = ?').all(prproj.id) as MapRow[]).map((row) => [row.ref_id, row]));
  const save = db.prepare(`INSERT INTO prproj_maps (prproj_id, ref_id, name, path, media_id, how, candidates, sequence) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(prproj_id, ref_id) DO UPDATE SET name = excluded.name, path = excluded.path, media_id = excluded.media_id, how = excluded.how, candidates = excluded.candidates, sequence = excluded.sequence WHERE prproj_maps.how IS NOT 'bound'`);
  const matched: { ref_id: string; name: string; media_id: string; how: string }[] = [];
  const unmatched: { ref_id: string; name: string; path: string | null; candidates: Candidate[] }[] = [];
  for (const [key, clips] of fileClips) {
    const ref = refs.get(key) ?? { ref_id: key, name: clips[0].name, path: null };
    const bound = stored.get(key);
    if (bound?.how === 'bound' && bound.media_id) { matched.push({ ref_id: key, name: ref.name, media_id: bound.media_id, how: 'bound' }); continue; }
    const found = candidates(db, prproj, ref.name);
    const needed = Math.max(...clips.map((clip) => clip.out_ticks)) / parse.ticks_per_second;
    const long = found.filter((item) => item.duration !== null && item.duration >= needed - 1e-6);
    const pick = found.length === 1 ? { media: found[0], how: 'name' } : long.length === 1 ? { media: long[0], how: 'name_length' } : null;
    if (pick) matched.push({ ref_id: key, name: ref.name, media_id: pick.media.media_id, how: pick.how });
    else unmatched.push({ ref_id: key, name: ref.name, path: ref.path, candidates: found });
    save.run(prproj.id, key, ref.name, ref.path, pick?.media.media_id ?? null, pick?.how ?? null, JSON.stringify(found), sequence.id);
  }
  const available = projectFonts(db, prproj.project_id);
  const fonts = [...titleFonts].map((name) => ({ name, available: findFont(available, name) !== undefined }));
  return { sequence: { id: sequence.id, name: sequence.name }, matched, unmatched, generated: [...generated.values()], fonts };
}

type Source = { media_id: string; name: string; duration: number | null };

function tooShort(sequence: Sequence, tps: number, sources: Map<string, Source>, exclude: Set<string>) {
  const needed = new Map<string, number>();
  for (const { clip } of importedClips(sequence, exclude)) {
    if (clip.ref_kind === 'file') needed.set(refKey(clip), Math.max(needed.get(refKey(clip)) ?? 0, clip.out_ticks / tps));
  }
  return [...needed].flatMap(([ref_id, seconds]) => {
    const source = sources.get(ref_id)!;
    return source.duration !== null && seconds - source.duration > TRIM_LIMIT_SECONDS
      ? [{ ref_id, name: source.name, media_id: source.media_id, needed_seconds: seconds, actual_seconds: source.duration }] : [];
  });
}

function cutShape(sequence: Sequence, clip: Clip) {
  const opacity = clip.opacity === undefined ? {} : { opacity: clip.opacity };
  if (!clip.source_size) return opacity;
  const [w, h] = clip.source_size;
  const scale = (clip.motion?.scale || 1) / Math.min(sequence.w / w, sequence.h / h);
  const pos = clip.motion?.pos ?? [0.5, 0.5];
  const fitted = Math.abs(scale - 1) < SHAPE_EPSILON && pos.every((value) => Math.abs(value - 0.5) < SHAPE_EPSILON);
  return fitted ? opacity : { ...opacity, motion: { scale, pos } };
}

function importOps(sequence: Sequence, tps: number, sources: Map<string, Source>, exclude: Set<string>, fonts: ProjectFont[], textLang: string, fps: EditDoc['sequence']['fps']) {
  const frame = (ticks: number) => Math.round((ticks / tps) * (fps.num / fps.den)); const time = (ticks: number) => rat(ticks, tps);
  const milliseconds = (frames: number) => Math.round((frames * fps.den * 1000) / fps.num);
  const dissolves = (clip: Clip) => ({
    head: clip.head_ticks ? frame(clip.start_ticks + clip.head_ticks) - frame(clip.start_ticks) : 0,
    tail: clip.tail_ticks ? frame(clip.end_ticks) - frame(clip.end_ticks - clip.tail_ticks) : 0,
  });
  const ops: Op[] = [{ op: 'project.set_sequence', args: { w: sequence.w, h: sequence.h, out_fps: rat(tps, sequence.frame_ticks), length: frame(sequence.length_ticks) } }];
  const imported = { cuts: 0, audio_clips: 0, texts: 0 }; const skipped = { generated: 0, disabled: 0, muted: 0, excluded: 0 }; let trimmed = 0;
  const warnings = new Set<string>(); const slots = new Set<string>();
  const addTitles = (track: Track, clip: Clip) => {
    const { head, tail } = dissolves(clip);
    clip.texts!.forEach((title, index) => {
      const font = findFont(fonts, title.font);
      if (!font) warnings.add(`font ${title.font} is not in the project; it is placed and drawn as Pretendard Black`);
      const made = titleCues(title, font?.info ?? BUNDLED_FALLBACK_FONT, {
        w: sequence.w, h: sequence.h, seq_in: frame(clip.start_ticks), seq_out: frame(clip.end_ticks),
        layer: track.index * LAYERS_PER_TRACK + index, fade_in_ms: milliseconds(head), fade_out_ms: milliseconds(tail),
      });
      if (!slots.has(made.slot_name)) { slots.add(made.slot_name); ops.push({ op: 'slot.update', args: { name: made.slot_name, style: made.slot } }); }
      for (const cue of made.cues) {
        imported.texts += 1;
        ops.push({ op: 'text.add', args: { ...cue, id: `${PRPROJ_CUE_PREFIX}${randomUUID().slice(0, 8)}`, lang: textLang } });
      }
    });
  };
  for (const track of sequence.tracks) {
    const name = trackName(track);
    if (exclude.has(name)) { skipped.excluded += track.clips.length; continue; }
    if (track.muted) { skipped.muted += track.clips.length; continue; }
    if (track.kind === 'audio' && track.clips.length) ops.push({ op: 'audio.set_track', args: { track: name } });
    for (const clip of track.clips) {
      if (!clip.disabled) for (const warning of clip.warnings ?? []) warnings.add(warning);
      if (clip.texts?.length) {
        if (clip.disabled) skipped.disabled += 1; else addTitles(track, clip);
        continue;
      }
      if (clip.ref_kind !== 'file') { skipped.generated += 1; continue; }
      if (clip.disabled) { skipped.disabled += 1; continue; }
      const { media_id: media, duration } = sources.get(refKey(clip))!;
      const over = duration !== null && clip.out_ticks / tps - duration > MEASURE_EPSILON;
      if (over) trimmed += 1;
      const seqIn = frame(clip.start_ticks);
      if (track.kind === 'video') {
        imported.cuts += 1;
        const { head, tail } = dissolves(clip);
        ops.push({ op: 'cut.add', args: { id: `c_${randomUUID().slice(0, 8)}`, media, src_in_t: time(clip.in_ticks), src_out_t: over ? floorTime(duration) : time(clip.out_ticks), seq_in: seqIn, track: track.index, speed: clip.speed, origin: 'prproj', ...cutShape(sequence, clip), dissolve_in: head, dissolve_out: tail } });
      } else {
        imported.audio_clips += 1;
        const { head, tail } = dissolves(clip);
        const seqOut = over ? Math.min(frame(clip.end_ticks), seqIn + Math.floor(((duration - clip.in_ticks / tps) / clip.speed) * (fps.num / fps.den))) : frame(clip.end_ticks);
        ops.push({ op: 'audio.add_clip', args: { id: `${PRPROJ_AUDIO_PREFIX}${randomUUID().slice(0, 8)}`, track: name, media, seq_in: seqIn, seq_out: seqOut, src_in_t: time(clip.in_ticks), atempo: clip.speed, level_db: clip.level_db, fade_in: head, fade_out: tail, muted: clip.muted } });
      }
    }
  }
  if (imported.texts) ops.push({ op: 'text.set_kerning', args: { kerning: true } });
  return { ops, imported, skipped, trimmed, warnings: [...warnings] };
}

function samePlacementIds(doc: EditDoc, ops: Op[]) {
  const key = (clip: Record<string, unknown>) => JSON.stringify([clip.track, clip.media, clip.seq_in, clip.seq_out]);
  const incoming = new Set(ops.filter((op) => op.op === 'audio.add_clip').map((op) => key(op.args as Record<string, unknown>)));
  return doc.audio.clips.filter((clip) => incoming.has(key(clip))).map((clip) => clip.id);
}

function prprojMedia(db: Database, principal: Principal, mediaId: string) {
  const media = visibleMedia<PrprojMedia>(db, principal, mediaId);
  if (!media || media.kind !== 'prproj') throw new HttpError(404, { error: '.prproj media not found' });
  return media;
}

export const prprojOperations = [
  operation({
    tool: { name: 'prproj_map', description: '.prproj 시퀀스가 참조하는 외부 파일과 올린 미디어의 대응표, 글자가 쓰는 글꼴이 프로젝트에 있는지를 돌려준다.' },
    route: { method: 'POST', url: '/api/media/:prproj_id/prproj/map' }, roles: writers.roles, input: z.object({ prproj_id: id, sequence: id }),
    run: (services, principal, input) => {
      const { db } = services;
      const media = prprojMedia(db, principal, input.prproj_id); const parse = parsed(services, media.id);
      return ok(mapSequence(db, media, parse, sequenceOf(parse, input.sequence), new Set()));
    },
  }),
  operation({
    tool: { name: 'prproj_bind', description: '.prproj 참조 하나를 올린 미디어 하나에 직접 묶는다.' },
    route: { method: 'POST', url: '/api/media/:prproj_id/prproj/bind' }, roles: writers.roles, input: z.object({ prproj_id: id, ref_id: id, media_id: id }),
    run: (services, principal, input) => {
      const { db } = services;
      const media = prprojMedia(db, principal, input.prproj_id); const ref = parsed(services, media.id).refs.find((item) => item.ref_id === input.ref_id);
      if (!ref) throw new HttpError(404, { error: `Reference not found: ${input.ref_id}` });
      if (!db.prepare("SELECT id FROM media WHERE id = ? AND kind != 'prproj'").get(input.media_id)) throw new HttpError(404, { error: `Media not found: ${input.media_id}` });
      db.prepare(`INSERT INTO prproj_maps (prproj_id, ref_id, name, path, media_id, how) VALUES (?, ?, ?, ?, ?, 'bound')
        ON CONFLICT(prproj_id, ref_id) DO UPDATE SET media_id = excluded.media_id, how = 'bound', candidates = '[]'`).run(media.id, ref.ref_id, ref.name, ref.path, input.media_id);
      return ok({ ref_id: ref.ref_id, media_id: input.media_id, how: 'bound' });
    },
  }),
  operation({
    tool: { name: 'cut_import_prproj', description: '.prproj 시퀀스의 클립을 컷, 오디오 클립, 글자 묶음 하나로 가져온다. 글자는 text_lang 언어에 넣고, 앞선 가져오기로 생긴 것은 바꿔 넣는다. exclude_tracks로 트랙을 건너뛴다.' },
    route: { method: 'POST', url: '/api/projects/:project_id/import_prproj' }, roles: writers.roles,
    input: z.object({ project_id: id, media_id: id, sequence: id, exclude_tracks: z.array(z.string().regex(/^[VA][1-9]\d*$/)).default([]), text_lang: id.default('EN'), base_version: z.number().int().min(0) }),
    run: (services, principal, input) => {
      const { db } = services;
      const project = findProject(db, input.project_id);
      if (!project) throw new HttpError(404, { error: 'Not found' });
      const media = prprojMedia(db, principal, input.media_id); const parse = parsed(services, media.id);
      const sequence = sequenceOf(parse, input.sequence); const exclude = new Set(input.exclude_tracks);
      const map = mapSequence(db, media, parse, sequence, exclude);
      if (map.unmatched.length) throw new HttpError(409, { error: 'Unmatched references', unmatched: map.unmatched });
      const duration = db.prepare("SELECT json_extract(probe, '$.duration') AS duration FROM media WHERE id = ?");
      const sources = new Map(map.matched.map((item) => [item.ref_id, { media_id: item.media_id, name: item.name, duration: (duration.get(item.media_id) as { duration: number | null }).duration }]));
      const short = tooShort(sequence, parse.ticks_per_second, sources, exclude);
      if (short.length) throw new HttpError(409, { error: 'Sources shorter than their clips', too_short: short });
      const current = loadDoc(db, project);
      const { ops, imported, skipped, trimmed, warnings } = importOps(sequence, parse.ticks_per_second, sources, exclude, projectFonts(db, project.id), input.text_lang, current.doc.sequence.fps);
      const clear: Op = { op: 'prproj.clear', args: { audio_ids: samePlacementIds(current.doc, ops) } };
      return ok({ ...applyBatch(services, project, principal, newBatchId(), [clear, ...ops]), imported, skipped, trimmed, warnings });
    },
  }),
];
