import { afterEach, describe, expect, it } from 'vitest';
import { agent, batch, call, claim, director, fail, finish, mediaOf, probeResult, project, proxyResult, setup, teardown, upload, shorts50Project } from './helpers.js';

afterEach(teardown);

describe('media status', () => {
  it('moves a video through transcoding to ready, keeps ready on scene detection failure and marks a failed probe', async () => {
    const app = setup(); const p = await project(app, 'A');
    const video = await upload(app, p.id, 'v.mp4', Buffer.from('v'));
    expect(video.status).toBe('transcoding');
    await finish(app, video.id, 'probe', probeResult(video.id));
    expect((await mediaOf(app, video.id)).status).toBe('transcoding');
    await finish(app, video.id, 'proxy', proxyResult(video.id));
    expect((await mediaOf(app, video.id)).status).toBe('ready');
    expect((await fail(app, await claim(app, ['scene_detect']), 'scenedetect crashed')).statusCode).toBe(200);
    expect((await mediaOf(app, video.id)).status).toBe('ready');

    const broken = await upload(app, p.id, 'broken.mp4', Buffer.from('broken'));
    expect((await fail(app, await claim(app, ['probe']), 'ffprobe exited 1')).statusCode).toBe(200);
    expect((await mediaOf(app, broken.id)).status).toBe('failed');
  });
});

describe('review follow-ups', () => {
  it('lets only the director release a hold', async () => {
    const app = setup(); const p = await project(app, 'A');
    expect((await call(app, 'POST', `/api/projects/${p.id}/hold`, { hold: true }, agent)).statusCode).toBe(200);
    expect((await call(app, 'POST', `/api/projects/${p.id}/hold`, { hold: false }, agent)).statusCode).toBe(403);
    expect((await call(app, 'POST', `/api/projects/${p.id}/hold`, { hold: false }, director)).statusCode).toBe(200);
  });

  it('refuses to re-detect scenes over labelled scenes unless forced', async () => {
    const app = setup(); const p = await project(app, 'A'); const video = await upload(app, p.id, 'v.mp4', Buffer.from('v'));
    await finish(app, video.id, 'probe', probeResult(video.id));
    await finish(app, video.id, 'proxy', proxyResult(video.id));
    await finish(app, video.id, 'scene_detect', { scenes: [{ in_frame: 0, out_frame: 300 }, { in_frame: 300, out_frame: 600 }] });
    expect((await call(app, 'POST', `/api/media/${video.id}/scene_detect`, {})).statusCode).toBe(202);
    const [scene] = (await call(app, 'GET', `/api/media/${video.id}/scenes`)).json();
    expect((await batch(app, p.id, [{ op: 'scene.label', target_id: scene.id, args: { label: '보스' } }])).statusCode).toBe(200);
    const refused = await call(app, 'POST', `/api/media/${video.id}/scene_detect`, {});
    expect(refused.statusCode).toBe(409);
    expect((await call(app, 'POST', `/api/media/${video.id}/scene_detect`, { force: true })).statusCode).toBe(202);
  });
});

describe('subtitles', () => {
  it('exports the same SRT that was imported', async () => {
    const app = setup(); const p = await shorts50Project(app, 'S');
    const srt = '1\n00:00:01,000 --> 00:00:02,480\n첫 줄\n둘째 줄\n\n2\n00:00:03,040 --> 00:00:04,000\nHello\n';
    const imported = await call(app, 'POST', `/api/projects/${p.id}/texts/import_srt`, { lang: 'KO', srt, slot: 'sub', offset_frames: 0, base_version: 0 });
    expect(imported.statusCode).toBe(200);
    const doc = (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json().doc;
    expect(doc.texts.KO.map((c: Record<string, unknown>) => [c.seq_in, c.seq_out, c.text, c.slot])).toEqual([[50, 124, '첫 줄\n둘째 줄', 'sub'], [152, 200, 'Hello', 'sub']]);
    const exported = await call(app, 'GET', `/api/projects/${p.id}/texts/KO/srt`);
    expect(exported.statusCode).toBe(200);
    expect(exported.body).toBe(srt);
  });

  it.each([{ slot: undefined }, { slot: 'caption' }])('creates the bottom caption slot together with the cues when slot is $slot', async ({ slot }) => {
    const app = setup(); const p = await project(app, 'S', 'longform');
    const srt = '1\n00:00:01,000 --> 00:00:02,000\n첫 줄\n\n2\n00:00:03,000 --> 00:00:04,000\n둘째\n';
    expect((await call(app, 'POST', `/api/projects/${p.id}/texts/import_srt`, { lang: 'KO', srt, slot, base_version: 0 })).statusCode).toBe(200);
    const loaded = (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json();
    expect(loaded.version).toBe(1);
    expect(loaded.doc.text_slots.caption).toMatchObject({ size: 49, pos: [960, 972], anchor: 'bottom', max_width: 1690 });
    expect(loaded.doc.texts.KO.map((c: { slot: string }) => c.slot)).toEqual(['caption', 'caption']);
  });

  it('keeps a caption slot that the project already defines', async () => {
    const app = setup(); const p = await project(app, 'S', 'longform');
    expect((await batch(app, p.id, [{ op: 'slot.update', args: { name: 'caption', style: { size: 33, anchor: 'bottom', pos: [100, 200] } } }])).statusCode).toBe(200);
    const srt = '1\n00:00:01,000 --> 00:00:02,000\n첫 줄\n';
    expect((await call(app, 'POST', `/api/projects/${p.id}/texts/import_srt`, { lang: 'KO', srt, base_version: 1 })).statusCode).toBe(200);
    const { doc } = (await call(app, 'GET', `/api/projects/${p.id}/doc`)).json();
    expect(doc.text_slots.caption).toMatchObject({ size: 33, pos: [100, 200] });
    expect(doc.texts.KO[0].slot).toBe('caption');
  });
});

