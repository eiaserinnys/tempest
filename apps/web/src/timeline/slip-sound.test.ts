import { describe, expect, it } from 'vitest';
import { PendingEdits } from '../doc/pending';
import type { AudioClip, Cut, Edit, EditDoc, Op } from '../doc/types';
import { slipPress } from './keys';
import { slipEdit } from './element-kinds';

const fps = { num: 60, den: 1 };
const seconds = (num: number, den = 1) => ({ num, den });
const cut = (patch: Partial<Cut> = {}) => ({ id: 'c', rev: 3, media: 'm', seq_in: 600, seq_out: 720, src_in_t: seconds(5), src_out_t: seconds(7), speed: 1, ...patch }) as Cut;
const clip = (id: string, patch: Partial<AudioClip> = {}) => ({ id, rev: 1, track: 'A1', media: 'm', seq_in: 600, seq_out: 720, src_in_t: seconds(5), atempo: 1, level_db: null, fade_in: 0, fade_out: 0, ...patch }) as AudioClip;
const docOf = (picture: Cut, clips: AudioClip[]) => ({ cuts: [picture], audio: { tracks: {}, clips } }) as unknown as EditDoc;
const opsOf = (edit: Edit, doc: EditDoc) => (typeof edit === 'function' ? edit(doc, { amount: 0, presses: 1 }) : edit);
const summary = (ops: Op[] | null) => ops?.map((op) => [op.op, op.target_id, op.args]) ?? null;
const slipped = (picture: Cut, clips: AudioClip[], frames: number, duration: number | null) => summary(opsOf(slipEdit(picture.id, frames, fps, duration), docOf(picture, clips)));

describe('슬립과 동기 소리', () => {
  it('moves the cut and its sync sound by the same source time and leaves other clips alone', () => {
    const clips = [clip('sync'), clip('music', { media: 'song' }), clip('off', { src_in_t: seconds(6) })];
    expect(slipped(cut(), clips, -30, 60)).toEqual([
      ['cut.slip', 'c', { delta_t: seconds(-1, 2) }],
      ['audio.update_clip', 'sync', { src_in_t: seconds(9, 2) }],
    ]);
  });

  it('moves a faster cut and its sound by the source time the speed covers', () => {
    expect(slipped(cut({ speed: 2, src_out_t: seconds(9) }), [clip('sync', { atempo: 2 })], 30, 60)).toEqual([
      ['cut.slip', 'c', { delta_t: seconds(1) }],
      ['audio.update_clip', 'sync', { src_in_t: seconds(6) }],
    ]);
  });

  it('stops at the start of a J cut sound before the picture reaches its own start', () => {
    const picture = cut({ src_in_t: seconds(1), src_out_t: seconds(3) });
    const lead = clip('j', { seq_in: 570, src_in_t: seconds(1, 2) });
    expect(slipped(picture, [lead], -600, 60)).toEqual([
      ['cut.slip', 'c', { delta_t: seconds(-1, 2) }],
      ['audio.update_clip', 'j', { src_in_t: seconds(0) }],
    ]);
    expect(slipped(picture, [], -600, 60)).toEqual([['cut.slip', 'c', { delta_t: seconds(-1) }]]);
  });

  it('stops at the end the server accepts for whichever of cut and sound gets there first', () => {
    const tail = clip('l', { seq_out: 780 });
    expect(slipped(cut(), [tail], 600, 10)).toEqual([
      ['cut.slip', 'c', { delta_t: seconds(121, 60) }],
      ['audio.update_clip', 'l', { src_in_t: seconds(421, 60) }],
    ]);
    expect(slipped(cut(), [clip('sync')], 600, 10)).toEqual([
      ['cut.slip', 'c', { delta_t: seconds(3) }],
      ['audio.update_clip', 'sync', { src_in_t: seconds(8) }],
    ]);
  });

  it('makes no edit when there is no room to move', () => {
    expect(slipped(cut({ src_in_t: seconds(0), src_out_t: seconds(2) }), [], -30, 60)).toBeNull();
  });
});

async function pressed(picture: Cut, clips: AudioClip[], presses: number[], duration: number) {
  const sent: Op[][] = [];
  let limits = 0;
  const edits = new PendingEdits<EditDoc>({
    confirmed: () => ({ version: 1, doc: docOf(picture, clips) }),
    reduce: (doc) => doc,
    send: async (_batch, ops) => { sent.push(ops); return { version: 2 }; },
    reload: async () => {},
    failed: () => 'failed',
    changed: () => {},
  });
  await Promise.all(presses.map((frames) => edits.apply(...slipPress(picture.id, frames, fps, duration, () => { limits += 1; }))));
  return { sent: sent.map(summary), limits };
}

describe('쉼표와 마침표 슬립의 동기 소리', () => {
  it('sends the sound clip with a single press in one batch', async () => {
    expect(await pressed(cut(), [clip('sync')], [1], 60)).toEqual({
      sent: [[['cut.slip', 'c', { delta_t: seconds(1, 60) }], ['audio.update_clip', 'sync', { src_in_t: seconds(301, 60) }]]], limits: 0,
    });
  });

  it('fits merged presses to the sound limit and says so once', async () => {
    const picture = cut({ src_in_t: seconds(1), src_out_t: seconds(3) });
    expect(await pressed(picture, [clip('j', { seq_in: 570, src_in_t: seconds(1, 2) })], [-20, -20], 60)).toEqual({
      sent: [[['cut.slip', 'c', { delta_t: seconds(-1, 2) }], ['audio.update_clip', 'j', { src_in_t: seconds(0) }]]], limits: 1,
    });
  });
});
