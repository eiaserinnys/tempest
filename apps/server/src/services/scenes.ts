import { compare } from '@tempest/edit-doc';
import { z } from 'zod';
import type { Database } from '../db.js';
import type { Principal } from '../auth.js';
import { HttpError, readers, writers, type Services } from './context.js';
import { applyBatch } from './docs.js';
import { findProject, newBatchId } from './doc-store.js';
import { enqueue, findJob, jobView, latestJob, notifyJob } from './jobs-queue.js';
import { ok, operation } from './operation.js';
import { findScene, frameRange, inT, outT, sceneView, sourceTiming, type SceneRow } from './scene-store.js';
import { canSeeMedia, visibleMedia } from './visibility.js';

const id = z.string().min(1);
const list = z.string().optional().transform((value) => (value ? value.split(',').map((item) => item.trim()).filter(Boolean) : []));
const searchQuery = z.object({
  category: z.string().optional(), project: z.string().optional(), library: z.string().optional(), tags: list, text: z.string().optional(), min_len: z.coerce.number().optional(), max_len: z.coerce.number().optional(),
  source: z.string().optional(), uploaded_by: z.string().optional(), limit: z.coerce.number().int().positive().max(5000).default(1000),
});
const notFound = () => new HttpError(404, { error: 'Not found' });

const scenesOfMedia = (db: Database, mediaId: string) => db.prepare('SELECT * FROM scenes WHERE media_id = ? ORDER BY in_sec').all(mediaId) as SceneRow[];
function hasSceneGap(db: Database, mediaId: string) {
  const rows = scenesOfMedia(db, mediaId);
  return rows.some((row, index) => compare(inT(row), index ? outT(rows[index - 1]) : { num: 0, den: 1 }) > 0);
}

function replaceWithWholeScene(services: Services, principal: Principal, media: { id: string; project_id: string }) {
  const timing = sourceTiming(services.db, media.id);
  if (!timing || timing.frames <= 0) throw new HttpError(409, { error: 'Media length is unknown' });
  const removals = scenesOfMedia(services.db, media.id).map((scene) => ({ op: 'scene.remove' as const, target_id: scene.id, expected_rev: scene.rev }));
  const whole = { op: 'scene.create' as const, args: { media: media.id, ...frameRange(timing.fps, 0, timing.frames) } };
  const { batch_id } = applyBatch(services, findProject(services.db, media.project_id)!, principal, newBatchId(), [...removals, whole]);
  return ok({ mode: 'single', batch_id, scenes: scenesOfMedia(services.db, media.id).map(sceneView) });
}

export const sceneOperations = [
  operation({
    tool: { name: 'scene_list', description: '미디어 하나의 씬 목록을 시작 순서로 돌려준다.' },
    route: { method: 'GET', url: '/api/media/:media_id/scenes' }, roles: readers.roles, input: z.object({ media_id: id }),
    run: ({ db }, principal, input) => {
      const media = visibleMedia<{ id: string; project_id: string; uploaded_by: string; trashed_at: string | null }>(db, principal, input.media_id);
      if (!media || media.trashed_at) throw notFound();
      return ok(scenesOfMedia(db, input.media_id).map(sceneView));
    },
  }),
  operation({
    tool: { name: 'scene_search', description: '대분류, 프로젝트, 프로젝트 라이브러리, 태그(쉼표 구분), 글, 길이(초), 소스, 올린 사람으로 씬을 찾는다.' },
    route: { method: 'GET', url: '/api/scenes' }, roles: readers.roles, input: searchQuery,
    run: ({ db }, principal, q) => {
      const where: string[] = ['m.trashed_at IS NULL']; const params: (string | number)[] = [];
      const add = (clause: string, ...values: (string | number)[]) => { where.push(clause); params.push(...values); };
      if (q.category) add('p.category_id = ?', q.category);
      if (q.project) add('m.project_id = ?', q.project);
      if (q.library) add('s.media_id IN (SELECT media_id FROM project_media WHERE project_id = ?)', q.library);
      if (q.source) add('s.media_id = ?', q.source);
      if (q.uploaded_by) add('m.uploaded_by = ?', q.uploaded_by);
      if (q.min_len !== undefined) add('s.len_sec >= ?', q.min_len);
      if (q.max_len !== undefined) add('s.len_sec <= ?', q.max_len);
      for (const tag of q.tags) add('EXISTS (SELECT 1 FROM json_each(s.tags) WHERE value = ?)', tag);
      if (q.text) add("(s.label LIKE ? ESCAPE '\\' OR s.tags LIKE ? ESCAPE '\\')", ...Array(2).fill(`%${q.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
      const rows = db.prepare(`SELECT s.*, m.project_id AS m_project_id, m.uploaded_by AS m_uploaded_by FROM scenes s JOIN media m ON m.id = s.media_id JOIN projects p ON p.id = m.project_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.media_id, s.in_sec LIMIT ?`).all(...params, q.limit) as (SceneRow & { m_project_id: string; m_uploaded_by: string })[];
      const seen = new Map<string, boolean>();
      const visible = (row: (typeof rows)[number]) => {
        if (!seen.has(row.media_id)) seen.set(row.media_id, canSeeMedia(db, principal, { id: row.media_id, project_id: row.m_project_id, uploaded_by: row.m_uploaded_by }));
        return seen.get(row.media_id)!;
      };
      return ok(rows.filter(visible).map(sceneView));
    },
  }),
  operation({
    tool: {
      name: 'scene_detect',
      description: [
        '원본의 씬을 다시 나눈다. 라벨이나 태그를 달았거나 좋아요를 켰거나 손으로 고친 씬이 있으면 force가 있어야 덮어쓴다.',
        'mode: adaptive(기본)는 프록시에서 장면 전환 탐지 작업을 건다. lull은 화면 움직임과 타격음이 잦아드는 소강 구간에서 자르는 탐지 작업을 건다(adaptive_threshold, min_scene_len, same_picture는 쓰지 않는다). single은 작업 없이 바로 원본 전체를 씬 하나로 바꾼다(history_undo로 되돌린다).',
        'adaptive_threshold(1~10): 낮을수록 더 많이 자른다.',
        'min_scene_len(1~600 정수, 프록시 프레임): 이보다 짧은 씬은 앞 씬에 붙는다.',
        'same_picture(0.3~0.95): 효과가 지나간 뒤 같은 화면으로 볼 상관 문턱. 낮을수록 더 많이 버린다(덜 자른다).',
      ].join('\n'),
    },
    route: { method: 'POST', url: '/api/media/:media_id/scene_detect' }, roles: writers.roles,
    input: z.object({
      media_id: id, force: z.boolean().default(false), mode: z.enum(['adaptive', 'lull', 'single']).default('adaptive'), adaptive_threshold: z.number().min(1).max(10).optional(),
      min_scene_len: z.number().int().min(1).max(600).optional(), same_picture: z.number().min(0.3).max(0.95).optional(),
    }),
    run: (services, principal, input) => {
      const { db, now } = services;
      const media = visibleMedia<{ id: string; project_id: string; uploaded_by: string }>(db, principal, input.media_id);
      if (!media) throw notFound();
      const kept = db.prepare("SELECT COUNT(*) AS n FROM scenes WHERE media_id = ? AND (label IS NOT NULL OR tags != '[]' OR by != 'detector' OR liked = 1)").get(media.id) as { n: number };
      const gap = hasSceneGap(db, media.id);
      if ((kept.n > 0 || gap) && !input.force) throw new HttpError(409, { error: 'Media has labelled, liked or edited scenes; send force to replace them', scenes: kept.n, has_gap: gap });
      if (input.mode === 'single') return replaceWithWholeScene(services, principal, media);
      const proxy = latestJob(db, media.id, 'proxy');
      if (!proxy) throw new HttpError(409, { error: 'Media has no proxy job' });
      const { media_id: _media, force: _force, mode, ...tuning } = input;
      const args = mode === 'lull' ? { detector: 'lull' } : tuning;
      const jobId = enqueue(db, now(), 'scene_detect', media.id, proxy.id, { args }); notifyJob(services, jobId);
      return ok({ mode, job: jobView(db, findJob(db, jobId)!) }, 202);
    },
  }),
  operation({
    route: { method: 'PUT', url: '/api/scenes/:scene_id/like' }, roles: writers.roles, input: z.object({ scene_id: id, liked: z.boolean() }),
    run: ({ db }, principal, input) => {
      const scene = findScene(db, input.scene_id);
      if (!scene || !visibleMedia(db, principal, scene.media_id)) throw notFound();
      db.prepare('UPDATE scenes SET liked = ? WHERE id = ?').run(input.liked ? 1 : 0, scene.id);
      return ok(sceneView(findScene(db, scene.id)!));
    },
  }),
  operation({
    tool: { name: 'scene_update', description: '씬의 라벨과 태그를 고친다. 그 미디어가 속한 프로젝트에 scene.label 묶음 하나로 적용한다.' },
    roles: writers.roles,
    input: z.object({ scene_id: id, label: z.string().nullable().optional(), tags: z.array(z.string()).optional(), expected_rev: z.number().int().optional() }),
    run: (services, principal, input) => {
      const scene = findScene(services.db, input.scene_id);
      const media = scene && visibleMedia(services.db, principal, scene.media_id);
      if (!scene || !media) throw notFound();
      const args = { ...(input.label !== undefined ? { label: input.label } : {}), ...(input.tags ? { tags: input.tags } : {}) };
      const op = { op: 'scene.label' as const, target_id: scene.id, args, ...(input.expected_rev !== undefined ? { expected_rev: input.expected_rev } : {}) };
      return ok(applyBatch(services, findProject(services.db, media.project_id)!, principal, newBatchId(), [op]));
    },
  }),
];
