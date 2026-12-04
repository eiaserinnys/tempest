import { afterEach, describe, expect, it } from 'vitest';
import { call, claim, complete, finish, probeResult, project, setup, teardown, upload } from './helpers.js';

afterEach(teardown);
const TPS = 254016000000; const F = 4237833600;
const clip = (ref_id: string | null, ref_kind: string, name: string, start: number, end: number, inTicks: number, outTicks: number, extra: object = {}) =>
  ({ ref_id, ref_kind, name, start_ticks: start * F, end_ticks: end * F, in_ticks: inTicks, out_ticks: outTicks, speed: 1, disabled: false, ...extra });
const parseResult = {
  ticks_per_second: TPS,
  sequences: [{
    id: 'seq-1', name: 'Trailer 60s', w: 2560, h: 1440, frame_ticks: F, length_ticks: 600 * F,
    tracks: [
      { kind: 'video', index: 1, muted: false, clips: [
        clip('r_a', 'file', 'shot_a.mp4', 0, 120, 0, 120 * F),
        clip('r_dup', 'file', 'dup.mp4', 120, 240, 10 * TPS, 10 * TPS + 240 * F, { speed: 2 }),
        clip('r_dup2', 'file', 'dup.mp4', 240, 300, 0, 60 * F),
        clip('r_gen', 'generated', 'Adjustment Layer', 0, 300, 0, 300 * F),
        clip('r_a', 'file', 'shot_a.mp4', 300, 360, 0, 60 * F, { disabled: true }),
      ] },
      { kind: 'video', index: 2, muted: false, clips: [clip('r_miss', 'file', 'logo.png', 0, 600, 0, 600 * F)] },
      { kind: 'video', index: 3, muted: true, clips: [clip('r_a', 'file', 'shot_a.mp4', 0, 60, 0, 60 * F)] },
      { kind: 'video', index: 4, muted: false, clips: [clip('r_a', 'file', 'shot_a.mp4', 60, 120, 0, 60 * F)] },
      { kind: 'audio', index: 1, muted: false, clips: [clip('r_bgm', 'file', 'BGM.wav', 0, 600, 0, 600 * F)] },
      { kind: 'audio', index: 2, muted: true, clips: [clip('r_bgm', 'file', 'BGM.wav', 0, 100, 0, 100 * F)] },
    ],
  }],
  refs: [
    { ref_id: 'r_a', ref_kind: 'file', name: 'shot_a.mp4', path: 'D:/src/shot_a.mp4' },
    { ref_id: 'r_dup', ref_kind: 'file', name: 'dup.mp4', path: 'D:/src/a/dup.mp4' },
    { ref_id: 'r_dup2', ref_kind: 'file', name: 'dup.mp4', path: 'D:/src/b/dup.mp4' },
    { ref_id: 'r_miss', ref_kind: 'file', name: 'logo.png', path: 'D:/gfx/logo.png' },
    { ref_id: 'r_gen', ref_kind: 'generated', name: 'Adjustment Layer', path: null },
    { ref_id: 'r_bgm', ref_kind: 'file', name: 'BGM.wav', path: 'D:/snd/BGM.wav' },
  ],
};

async function source(app: ReturnType<typeof setup>, projectId: string, name: string, duration: number) {
  const media = await upload(app, projectId, name, Buffer.from(`${name}-${duration}`));
  await finish(app, media.id, 'probe', probeResult(media.id, duration)); return media;
}

describe('.prproj import', () => {
  it('parses, maps by name and length, blocks on unmatched, binds and imports one batch', async () => {
    const app = setup(); const p = await project(app, 'Trailer');
    const shot = await source(app, p.id, 'shot_a.mp4', 10);
    const short = await source(app, p.id, 'dup.mp4', 3);
    const long = await source(app, p.id, 'dup.mp4', 20);
    const bgm = await source(app, p.id, 'bgm.wav', 30);

    const prproj = await upload(app, p.id, 'edit.prproj', Buffer.from('gzip-xml'));
    const jobs = (await call(app, 'GET', `/api/media/${prproj.id}/jobs`)).json();
    expect(jobs.map((j: { kind: string; priority: number; status: string }) => [j.kind, j.priority, j.status])).toEqual([['prproj_parse', 1, 'queued']]);
    const parse = await claim(app, ['prproj_parse']);
    expect(parse.media_id).toBe(prproj.id); expect(parse.inputs.source).toMatch(/^http/);
    expect((await complete(app, parse, { ...parseResult, sequences: 'x' })).statusCode).toBe(400);
    expect((await complete(app, parse, parseResult)).statusCode).toBe(200);

    const map = await call(app, 'POST', `/api/media/${prproj.id}/prproj/map`, { sequence: 'Trailer 60s' });
    expect(map.statusCode).toBe(200);
    const body = map.json();
    expect(body.matched.map((m: { ref_id: string; media_id: string }) => [m.ref_id, m.media_id]).sort()).toEqual([['r_a', shot.id], ['r_bgm', bgm.id], ['r_dup', long.id]].sort());
    expect(body.unmatched.map((u: { ref_id: string }) => u.ref_id).sort()).toEqual(['r_dup2', 'r_miss']);
    expect(body.unmatched.find((u: { ref_id: string }) => u.ref_id === 'r_dup2').candidates.map((c: { media_id: string }) => c.media_id).sort()).toEqual([short.id, long.id].sort());
    expect(body.unmatched.find((u: { ref_id: string }) => u.ref_id === 'r_miss')).toMatchObject({ name: 'logo.png', path: 'D:/gfx/logo.png', candidates: [] });
    expect(body.generated).toEqual([{ ref_id: 'r_gen', name: 'Adjustment Layer', clips: 1 }]);

    const blocked = await call(app, 'POST', `/api/projects/${p.id}/import_prproj`, { media_id: prproj.id, sequence: 'seq-1', exclude_tracks: ['V2'], base_version: 0 });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().unmatched.map((u: { ref_id: string }) => u.ref_id)).toEqual(['r_dup2']);

    const bound = await call(app, 'POST', `/api/media/${prproj.id}/prproj/bind`, { ref_id: 'r_dup2', media_id: short.id });
    expect(bound.statusCode).toBe(200);
    const imported = await call(app, 'POST', `/api/projects/${p.id}/import_prproj`, { media_id: prproj.id, sequence: 'seq-1', exclude_tracks: ['V2'], base_version: 0 });
    expect(imported.statusCode).toBe(200);
    expect(imported.json()).toMatchObject({ version: 1, imported: { cuts: 4, audio_clips: 1 }, skipped: { generated: 1, disabled: 1, muted: 2, excluded: 1 } });

    const doc = (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc;
    expect(doc.sequence).toEqual({ w: 2560, h: 1440, fps: { num: 60000, den: 1001 }, length: 600 });
    const cuts = doc.cuts.map((c: Record<string, unknown>) => ({ media: c.media, track: c.track, speed: c.speed, origin: c.origin, seq_in: c.seq_in, seq_out: c.seq_out, src_in_t: c.src_in_t }));
    expect(cuts).toEqual(expect.arrayContaining([
      { media: shot.id, track: 1, speed: 1, origin: 'prproj', seq_in: 0, seq_out: 120, src_in_t: { num: 0, den: 1 } },
      { media: long.id, track: 1, speed: 2, origin: 'prproj', seq_in: 120, seq_out: 240, src_in_t: { num: 10, den: 1 } },
      { media: short.id, track: 1, speed: 1, origin: 'prproj', seq_in: 240, seq_out: 300, src_in_t: { num: 0, den: 1 } },
      { media: shot.id, track: 4, speed: 1, origin: 'prproj', seq_in: 60, seq_out: 120, src_in_t: { num: 0, den: 1 } },
    ]));
    expect(cuts).toHaveLength(4);
    expect(Object.keys(doc.audio.tracks)).toEqual(['A1']);
    expect(doc.audio.clips).toEqual([expect.objectContaining({ track: 'A1', media: bgm.id, seq_in: 0, seq_out: 600, src_in_t: { num: 0, den: 1 }, atempo: 1 })]);
  });
});

describe('.prproj import against measured sources', () => {
  const raw = (ref_id: string, name: string, start: number, end: number, inTicks: number, outTicks: number, extra: object = {}) =>
    ({ ref_id, ref_kind: 'file', name, start_ticks: start, end_ticks: end, in_ticks: inTicks, out_ticks: outTicks, speed: 1, disabled: false, ...extra });
  const sequence = (id: string, tracks: unknown[]) => ({ id, name: id, w: 1920, h: 1080, frame_ticks: F, length_ticks: 600 * F, tracks });
  const parse = {
    ticks_per_second: TPS,
    sequences: [
      sequence('seq-trim', [
        { kind: 'video', index: 1, muted: false, clips: [
          raw('r_c', 'clip.mp4', 0, 120 * F, 10 * TPS - 119 * F, 10 * TPS + F),
          raw('r_off', 'ghost.mov', 120 * F, 180 * F, 0, 60 * F, { disabled: true }),
        ] },
        { kind: 'video', index: 2, muted: true, clips: [raw('r_mute', 'ghost2.mov', 0, 60 * F, 0, 60 * F)] },
      ]),
      sequence('seq-short', [{ kind: 'video', index: 1, muted: false, clips: [raw('r_c', 'clip.mp4', 0, 700 * F, 0, 12 * TPS)] }]),
    ],
    refs: [
      { ref_id: 'r_c', ref_kind: 'file', name: 'clip.mp4', path: 'D:/c/clip.mp4' },
      { ref_id: 'r_off', ref_kind: 'file', name: 'ghost.mov', path: 'D:/c/ghost.mov' },
      { ref_id: 'r_mute', ref_kind: 'file', name: 'ghost2.mov', path: 'D:/c/ghost2.mov' },
    ],
  };
  async function prepared() {
    const app = setup(); const p = await project(app, 'Trailer');
    const media = await source(app, p.id, 'clip.mp4', 10);
    const prproj = await upload(app, p.id, 'edit.prproj', Buffer.from('gzip-xml'));
    expect((await complete(app, await claim(app, ['prproj_parse']), parse)).statusCode).toBe(200);
    return { app, p, media, prproj };
  }

  it('ignores references used only by disabled clips and muted tracks, and trims a source end one frame past the probe', async () => {
    const { app, p, media, prproj } = await prepared();
    const map = (await call(app, 'POST', `/api/media/${prproj.id}/prproj/map`, { sequence: 'seq-trim' })).json();
    expect(map.unmatched).toEqual([]);
    const imported = await call(app, 'POST', `/api/projects/${p.id}/import_prproj`, { media_id: prproj.id, sequence: 'seq-trim', base_version: 0 });
    expect(imported.statusCode).toBe(200);
    expect(imported.json()).toMatchObject({ trimmed: 1, imported: { cuts: 1 } });
    const [cut] = (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc.cuts;
    expect(cut).toMatchObject({ media: media.id, seq_in: 0, seq_out: 119, src_out_t: { num: 10, den: 1 } });
  });

  it('refuses a source more than a second shorter than the clip', async () => {
    const { app, p, media, prproj } = await prepared();
    const refused = await call(app, 'POST', `/api/projects/${p.id}/import_prproj`, { media_id: prproj.id, sequence: 'seq-short', base_version: 0 });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().too_short).toEqual([{ ref_id: 'r_c', name: 'clip.mp4', media_id: media.id, needed_seconds: 12, actual_seconds: 10 }]);
  });
});
