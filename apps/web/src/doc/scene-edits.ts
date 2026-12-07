import { rat, sec } from './time';
import type { Op, Rational, Scene } from './types';

type Fields = Partial<Pick<Scene, 'in_t' | 'out_t' | 'label' | 'tags'>>;

const same = (a: Rational, b: Rational) => a.num * b.den === b.num * a.den;
const frameOf = (time: Rational, fps: Rational) => Math.round((sec(time) * fps.num) / fps.den);

export const sceneOp = (scene: Scene, op: string, args: Record<string, unknown>): Op => ({ op, target_id: scene.id, expected_rev: scene.rev, args });
export const cutsInside = (scene: Scene, at: Rational) => sec(scene.in_t) + 1e-6 < sec(at) && sec(at) < sec(scene.out_t) - 1e-6;

function changed(scene: Scene, fields: Fields): Scene {
  const next = { ...scene, ...fields, rev: scene.rev + 1 };
  if (sec(next.out_t) <= sec(next.in_t) || next.in_t.num < 0) throw new Error('scene out_t must follow in_t');
  return same(next.in_t, scene.in_t) && same(next.out_t, scene.out_t) ? next : { ...next, clip_key: null, thumb_key: null };
}

export function applySceneEdits(scenes: Scene[], ops: Op[]): Scene[] {
  if (ops.some((op) => scenes.find((scene) => scene.id === op.target_id)?.rev !== op.expected_rev)) throw new Error('stale ops');
  return ops.reduce((list, op) => list.map((scene) => (scene.id === op.target_id ? changed(scene, op.args as Fields) : scene)), scenes);
}

function boundary(scenes: Scene[], leftId: string, rightId: string) {
  const index = scenes.findIndex((scene) => scene.id === rightId);
  const left = scenes[index - 1];
  const right = scenes[index];
  return left && (left.id === leftId || same(left.out_t, right.in_t)) ? { left, right } : null;
}

const boundaryOps = (left: Scene, right: Scene, at: Rational) => [sceneOp(left, 'scene.update', { out_t: at }), sceneOp(right, 'scene.update', { in_t: at })];

export function moveOps(scenes: Scene[], leftId: string, rightId: string, at: Rational) {
  const pair = boundary(scenes, leftId, rightId);
  return pair ? boundaryOps(pair.left, pair.right, at) : null;
}

export function nudgeStep(scenes: Scene[], leftId: string, rightId: string, frames: number, fps: Rational) {
  const pair = boundary(scenes, leftId, rightId);
  if (!pair) return 0;
  const from = frameOf(pair.left.out_t, fps);
  return Math.min(frameOf(pair.right.out_t, fps) - 1, Math.max(frameOf(pair.left.in_t, fps) + 1, from + frames)) - from;
}

export function nudgeOps(scenes: Scene[], leftId: string, rightId: string, frames: number, fps: Rational) {
  const step = nudgeStep(scenes, leftId, rightId, frames, fps);
  if (!step) return null;
  const { left, right } = boundary(scenes, leftId, rightId)!;
  return boundaryOps(left, right, rat((frameOf(left.out_t, fps) + step) * fps.den, fps.num));
}
