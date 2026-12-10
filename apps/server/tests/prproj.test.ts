import { afterEach, describe, expect, it } from 'vitest';
import { batch, call, claim, complete, finish, probeResult, project, setup, teardown, upload } from './helpers.js';

afterEach(teardown);
const TPS = 254016000000; const F = 4237833600;
const clip = (ref_id: string | null, ref_kind: string, name: string, start: number, end: number, inTicks: number, outTicks: number, extra: object = {}) =>
  ({ ref_id, ref_kind, name, start_ticks: start * F, end_ticks: end * F, in_ticks: inTicks, out_ticks: outTicks, speed: 1, disabled: false, ...extra });
const parseResult = {
  parser_version: 3,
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
    expect(doc.sequence).toEqual({ w: 2560, h: 1440, fps: { num: 60000, den: 1001 }, out_fps: { num: 60000, den: 1001 }, length: 600 });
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
    parser_version: 3,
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

describe('.prproj titles and cut shapes', () => {
  const layer = (text: string, font: string, align: number, pos: [number, number], leading = 0) => ({ text, font, size: 200, align, leading, pos });
  const parse = {
    parser_version: 3,
    ticks_per_second: TPS,
    sequences: [{ id: 'seq-title', name: 'Titles', w: 2560, h: 1440, frame_ticks: F, length_ticks: 600 * F, tracks: [
      { kind: 'video', index: 1, muted: false, clips: [clip('r_a', 'file', 'shot_a.mp4', 0, 120, 0, 120 * F, { source_size: [2560, 1440], motion: { scale: 0.5, pos: [0.25, 0.5] }, opacity: 0.8, head_ticks: 6 * F, tail_ticks: 12 * F })] },
      { kind: 'video', index: 2, muted: false, clips: [clip(null, 'generated', 'Graphic', 100, 160, 0, 60 * F, { tail_ticks: 9 * F, texts: [layer('First line\nSecond line', 'Brand-Bold', 2, [0.5, 0.5], -33)] })] },
      { kind: 'video', index: 3, muted: false, clips: [clip(null, 'generated', 'Graphic', 200, 260, 0, 60 * F, { texts: [layer('Left', 'Nope-Regular', 0, [0.1, 0.5]), layer('Right', 'Brand-Bold', 1, [0.9, 0.5])] })] },
      { kind: 'audio', index: 1, muted: false, clips: [clip('r_a', 'file', 'shot_a.mp4', 0, 120, 0, 120 * F)] },
    ] }],
    refs: [{ ref_id: 'r_a', ref_kind: 'file', name: 'shot_a.mp4', path: 'D:/src/shot_a.mp4' }],
  };

  it('imports one cue per line with placement and fades, shapes cuts, and replaces only what an earlier import made', async () => {
    const app = setup(); const p = await project(app, 'Trailer');
    await source(app, p.id, 'shot_a.mp4', 10);
    const font = await upload(app, p.id, 'brand.ttf', Buffer.from('font-bytes'));
    await finish(app, font.id, 'font_probe', { families: ['Brand'], full_name: 'Brand Bold', postscript_name: 'Brand-Bold', units_per_em: 1000, win_ascent: 900, win_descent: 300 });
    const prproj = await upload(app, p.id, 'edit.prproj', Buffer.from('gzip-xml'));
    expect((await complete(app, await claim(app, ['prproj_parse']), parse)).statusCode).toBe(200);

    const map = (await call(app, 'POST', `/api/media/${prproj.id}/prproj/map`, { sequence: 'seq-title' })).json();
    expect(map.fonts).toEqual([{ name: 'Brand-Bold', available: true }, { name: 'Nope-Regular', available: false }]);
    expect(map.generated).toEqual([]);

    const load = async () => (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc;
    const run = () => call(app, 'POST', `/api/projects/${p.id}/import_prproj`, { media_id: prproj.id, sequence: 'seq-title', base_version: 0 });
    const first = await run();
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ imported: { cuts: 1, audio_clips: 1, texts: 4 }, skipped: { generated: 0 } });
    expect(first.json().warnings.filter((w: string) => w.includes('Nope-Regular'))).toHaveLength(1);

    const doc = await load();
    expect(doc.cuts[0]).toMatchObject({ motion: { scale: 0.5, pos: [0.25, 0.5] }, opacity: 0.8, dissolve_in: 6, dissolve_out: 12 });
    const cue = (text: string) => doc.texts.EN.find((item: { text: string }) => item.text === text);
    const fade = (out: number) => [{ at: 0, tags: [{ name: 'q', value: 2 }, { name: 'fad', value: [0, out] }] }];
    expect(cue('First line')).toMatchObject({ seq_in: 100, seq_out: 160, pos: [1280, 676.5], size: 240, alignment: 2, ass_overrides: fade(150) });
    expect(cue('Second line')).toMatchObject({ seq_in: 100, seq_out: 160, pos: [1280, 883.5], size: 240, alignment: 2, ass_overrides: fade(150) });
    expect(cue('Right')).toMatchObject({ seq_in: 200, seq_out: 260, pos: [2304, 780], size: 240, alignment: 3 });
    expect(cue('Left')).toMatchObject({ pos: [256, 768.24], size: 238.67, alignment: 1 });
    expect(cue('Right').layer).toBeGreaterThan(cue('Left').layer);
    expect(cue('Left').layer).toBeGreaterThan(cue('First line').layer);
    expect(doc.text_slots[cue('First line').slot]).toMatchObject({ font: 'Brand-Bold', color: '#FFFFFF', outline: null, shadow: false });
    expect(cue('Right').slot).toBe(cue('First line').slot);
    expect(Object.keys(doc.text_slots)).toHaveLength(2);

    expect((await batch(app, p.id, [{ op: 'text.add', args: { id: 'mine', lang: 'EN', seq_in: 0, seq_out: 30, text: 'Hand made' } }])).statusCode).toBe(200);
    expect((await run()).statusCode).toBe(200);
    const again = await load();
    expect(again.cuts).toHaveLength(doc.cuts.length);
    expect(again.audio.clips).toHaveLength(doc.audio.clips.length);
    expect(again.texts.EN).toHaveLength(doc.texts.EN.length + 1);
    expect(again.texts.EN.map((item: { id: string }) => item.id)).toContain('mine');
    expect(Object.keys(again.text_slots)).toHaveLength(2);
  });

  it('turns kerning on only when the imported sequence brings text', async () => {
    const app = setup(); const p = await project(app, 'Trailer');
    await source(app, p.id, 'shot_a.mp4', 10);
    const prproj = await upload(app, p.id, 'edit.prproj', Buffer.from('gzip-xml'));
    const titled = parse.sequences[0];
    const plain = { ...titled, id: 'seq-plain', name: 'Plain', tracks: titled.tracks.filter((track) => track.clips.every((item) => item.ref_kind === 'file')) };
    expect((await complete(app, await claim(app, ['prproj_parse']), { ...parse, sequences: [titled, plain] })).statusCode).toBe(200);
    const run = (sequence: string) => call(app, 'POST', `/api/projects/${p.id}/import_prproj`, { media_id: prproj.id, sequence, base_version: 0 });
    const load = async () => (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc;

    expect((await run('seq-plain')).json()).toMatchObject({ imported: { texts: 0 } });
    expect(await load()).not.toHaveProperty('kerning');
    expect((await run('seq-title')).statusCode).toBe(200);
    expect((await load()).kerning).toBe(true);
    expect((await call(app, 'GET', `/api/projects/${p.id}/texts/EN/ass`)).body).toContain('Kerning: yes');
  });
});

describe('.prproj sound', () => {
  const parse = {
    parser_version: 3,
    ticks_per_second: TPS,
    sequences: [{ id: 'seq-sound', name: 'Sound', w: 1920, h: 1080, frame_ticks: F, length_ticks: 300 * F, tracks: [
      { kind: 'audio', index: 1, muted: false, clips: [
        clip('r_bgm', 'file', 'bgm.wav', 0, 120, 0, 120 * F, { level_db: -8.39, muted: false, tail_ticks: 12 * F }),
        clip('r_bgm', 'file', 'bgm.wav', 120, 240, 0, 120 * F, { level_db: null, muted: true, head_ticks: 6 * F }),
      ] },
    ] }],
    refs: [{ ref_id: 'r_bgm', ref_kind: 'file', name: 'bgm.wav', path: 'D:/snd/bgm.wav' }],
  };
  async function uploaded(result: object) {
    const app = setup(); const p = await project(app, 'Trailer');
    await source(app, p.id, 'bgm.wav', 30);
    const prproj = await upload(app, p.id, 'edit.prproj', Buffer.from('gzip-xml'));
    expect((await complete(app, await claim(app, ['prproj_parse']), result)).statusCode).toBe(200);
    const run = () => call(app, 'POST', `/api/projects/${p.id}/import_prproj`, { media_id: prproj.id, sequence: 'seq-sound', base_version: 0 });
    return { app, p, prproj, run };
  }

  it('carries clip levels, mutes and transition fades into the document', async () => {
    const { app, p, run } = await uploaded(parse);
    expect((await run()).statusCode).toBe(200);
    const { clips } = (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc.audio;
    expect(clips.map((c: Record<string, unknown>) => [c.seq_in, c.level_db, c.muted, c.fade_in, c.fade_out]))
      .toEqual([[0, -8.39, false, 0, 12], [120, null, true, 6, 0]]);
  });

  it('reads a file parsed by an older parser again, once, and imports when that finishes', async () => {
    const { parser_version: _omitted, ...old } = parse;
    const { app, prproj, run } = await uploaded(old);
    const parseJobs = async () => (await call(app, 'GET', `/api/media/${prproj.id}/jobs`)).json().map((j: { status: string }) => j.status);
    for (const attempt of [await run(), await run()]) {
      expect(attempt.statusCode).toBe(409);
      expect(attempt.json().error).toBe('Premiere 파일을 새 방식으로 다시 읽는 중입니다. 잠시 뒤 다시 시도해 주세요');
    }
    expect(await parseJobs()).toEqual(['done', 'queued']);
    expect((await complete(app, await claim(app, ['prproj_parse']), parse)).statusCode).toBe(200);
    expect((await run()).statusCode).toBe(200);
  });
});

describe('.prproj import keeps the project edit fps', () => {
  const sequenceAt = (frameTicks: number, startFrame: number, endFrame: number) => ({
    parser_version: 3, ticks_per_second: TPS,
    sequences: [{ id: 'seq', name: 'seq', w: 2560, h: 1440, frame_ticks: frameTicks, length_ticks: 600 * frameTicks, tracks: [
      { kind: 'video', index: 1, muted: false, clips: [{ ref_id: 'r_a', ref_kind: 'file', name: 'shot_a.mp4', start_ticks: startFrame * frameTicks, end_ticks: endFrame * frameTicks, in_ticks: 0, out_ticks: (endFrame - startFrame) * frameTicks, speed: 1, disabled: false }] },
    ] }],
    refs: [{ ref_id: 'r_a', ref_kind: 'file', name: 'shot_a.mp4', path: 'D:/src/shot_a.mp4' }],
  });
  async function imported(frameTicks: number, startFrame: number, endFrame: number) {
    const app = setup(); const p = await project(app, 'Trailer');
    await source(app, p.id, 'shot_a.mp4', 10);
    const prproj = await upload(app, p.id, 'edit.prproj', Buffer.from('gzip-xml'));
    expect((await complete(app, await claim(app, ['prproj_parse']), sequenceAt(frameTicks, startFrame, endFrame))).statusCode).toBe(200);
    const run = await call(app, 'POST', `/api/projects/${p.id}/import_prproj`, { media_id: prproj.id, sequence: 'seq', base_version: 0 });
    expect(run.statusCode).toBe(200);
    return { app, p, doc: (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc };
  }

  it('prproj-24: a 24 fps sequence sets out_fps only and frames follow the 59.94 edit rate', async () => {
    const { app, p, doc } = await imported(TPS / 24, 24, 48);
    expect(doc.sequence).toMatchObject({ fps: { num: 60000, den: 1001 }, out_fps: { num: 24, den: 1 } });
    expect(doc.cuts).toHaveLength(1); expect(doc.cuts[0]).toMatchObject({ seq_in: 60, seq_out: 120 });
    const undone = await call(app, 'POST', `/api/projects/${p.id}/history/undo`, {});
    expect(undone.statusCode).toBe(200);
    expect((await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc.cuts).toHaveLength(0);
  });

  it('prproj-29.97: a 29.97 sequence lands on twice its frame numbers', async () => {
    const { doc } = await imported(2 * F, 60, 90);
    expect(doc.sequence).toMatchObject({ fps: { num: 60000, den: 1001 }, out_fps: { num: 30000, den: 1001 } });
    expect(doc.cuts[0]).toMatchObject({ seq_in: 120, seq_out: 180 });
  });
});
