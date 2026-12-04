import { randomUUID } from 'node:crypto';
import type { JobResult, Op } from '@tempest/contracts';
import { rat } from '@tempest/edit-doc';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { HttpError, writers, type Services } from './context.js';
import { findProject, newBatchId } from './doc-store.js';
import { applyBatch, sendError } from './docs.js';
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

function parsed(db: Database, mediaId: string) {
  const row = db.prepare('SELECT result FROM prproj_parses WHERE media_id = ?').get(mediaId) as { result: string } | undefined;
  if (!row) throw new HttpError(409, { error: '.prproj is not parsed yet' });
  return JSON.parse(row.result) as Parse;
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
  for (const track of sequence.tracks.filter((item) => !exclude.has(trackName(item)))) {
    for (const clip of track.clips) {
      const key = refKey(clip);
      if (clip.ref_kind === 'file') fileClips.set(key, [...(fileClips.get(key) ?? []), clip]);
      else generated.set(key, { ref_id: key, name: clip.name, clips: (generated.get(key)?.clips ?? 0) + 1 });
    }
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
  return { sequence: { id: sequence.id, name: sequence.name }, matched, unmatched, generated: [...generated.values()] };
}

function importOps(sequence: Sequence, tps: number, mediaOf: Map<string, string>, exclude: Set<string>) {
  const frame = (ticks: number) => Math.round(ticks / sequence.frame_ticks); const time = (ticks: number) => rat(ticks, tps);
  const ops: Op[] = [{ op: 'project.set_sequence', args: { w: sequence.w, h: sequence.h, fps: rat(tps, sequence.frame_ticks), length: frame(sequence.length_ticks) } }];
  const imported = { cuts: 0, audio_clips: 0 }; const skipped = { generated: 0, disabled: 0, muted: 0, excluded: 0 };
  for (const track of sequence.tracks) {
    const name = trackName(track);
    if (exclude.has(name)) { skipped.excluded += track.clips.length; continue; }
    if (track.muted) { skipped.muted += track.clips.length; continue; }
    if (track.kind === 'audio' && track.clips.length) ops.push({ op: 'audio.set_track', args: { track: name } });
    for (const clip of track.clips) {
      if (clip.ref_kind !== 'file') { skipped.generated += 1; continue; }
      if (clip.disabled) { skipped.disabled += 1; continue; }
      const media = mediaOf.get(refKey(clip))!;
      if (track.kind === 'video') {
        imported.cuts += 1;
        ops.push({ op: 'cut.add', args: { id: `c_${randomUUID().slice(0, 8)}`, media, src_in_t: time(clip.in_ticks), src_out_t: time(clip.out_ticks), seq_in: frame(clip.start_ticks), track: track.index, speed: clip.speed, origin: 'prproj' } });
      } else {
        imported.audio_clips += 1;
        ops.push({ op: 'audio.add_clip', args: { id: `a_${randomUUID().slice(0, 8)}`, track: name, media, seq_in: frame(clip.start_ticks), seq_out: frame(clip.end_ticks), src_in_t: time(clip.in_ticks), atempo: clip.speed } });
      }
    }
  }
  return { ops, imported, skipped };
}

export function registerPrproj(app: FastifyInstance, services: Services) {
  const { db } = services;
  const prprojMedia = (principal: Parameters<typeof visibleMedia>[1], mediaId: string) => {
    const media = visibleMedia<PrprojMedia>(db, principal, mediaId);
    if (!media || media.kind !== 'prproj') throw new HttpError(404, { error: '.prproj media not found' });
    return media;
  };

  app.post<{ Params: { id: string } }>('/api/media/:id/prproj/map', { config: writers }, async (request, reply) => {
    const body = z.object({ sequence: id }).parse(request.body);
    try {
      const media = prprojMedia(request.principal!, request.params.id); const parse = parsed(db, media.id);
      return mapSequence(db, media, parse, sequenceOf(parse, body.sequence), new Set());
    } catch (error) { return sendError(reply, error); }
  });

  app.post<{ Params: { id: string } }>('/api/media/:id/prproj/bind', { config: writers }, async (request, reply) => {
    const body = z.object({ ref_id: id, media_id: id }).parse(request.body);
    try {
      const media = prprojMedia(request.principal!, request.params.id); const ref = parsed(db, media.id).refs.find((item) => item.ref_id === body.ref_id);
      if (!ref) return reply.code(404).send({ error: `Reference not found: ${body.ref_id}` });
      if (!db.prepare("SELECT id FROM media WHERE id = ? AND kind != 'prproj'").get(body.media_id)) return reply.code(404).send({ error: `Media not found: ${body.media_id}` });
      db.prepare(`INSERT INTO prproj_maps (prproj_id, ref_id, name, path, media_id, how) VALUES (?, ?, ?, ?, ?, 'bound')
        ON CONFLICT(prproj_id, ref_id) DO UPDATE SET media_id = excluded.media_id, how = 'bound', candidates = '[]'`).run(media.id, ref.ref_id, ref.name, ref.path, body.media_id);
      return { ref_id: ref.ref_id, media_id: body.media_id, how: 'bound' };
    } catch (error) { return sendError(reply, error); }
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/import_prproj', { config: writers }, async (request, reply) => {
    const body = z.object({ media_id: id, sequence: id, exclude_tracks: z.array(z.string().regex(/^[VA][1-9]\d*$/)).default([]), base_version: z.number().int().min(0) }).parse(request.body);
    const project = findProject(db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Not found' });
    try {
      const media = prprojMedia(request.principal!, body.media_id); const parse = parsed(db, media.id);
      const sequence = sequenceOf(parse, body.sequence); const exclude = new Set(body.exclude_tracks);
      const map = mapSequence(db, media, parse, sequence, exclude);
      if (map.unmatched.length) return reply.code(409).send({ error: 'Unmatched references', unmatched: map.unmatched });
      const { ops, imported, skipped } = importOps(sequence, parse.ticks_per_second, new Map(map.matched.map((item) => [item.ref_id, item.media_id])), exclude);
      return { ...applyBatch(services, project, request.principal!, newBatchId(), ops), imported, skipped };
    } catch (error) { return sendError(reply, error); }
  });
}
