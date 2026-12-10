import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readZip } from './zip.js';
import { batch, call, director, finish, mediaOf, probeResult, setup, shorts50Project, teardown, upload, type App } from './helpers.js';

afterEach(teardown);
const t = (num: number, den = 1) => ({ num, den });
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skipPictures = !hasFfmpeg && process.env.TEMPEST_REQUIRE_FFMPEG !== '1';

const bytes = { boss: Buffer.from('boss-video-'.repeat(5000)), charge: Buffer.from('charge-video-'.repeat(3000)), music: Buffer.from('music-wave-'.repeat(2000)) };

async function seeded(app: App, title = '프리미어: 보스/전투?') {
  const p = await shorts50Project(app, title);
  const boss = await upload(app, p.id, 'boss rush.mp4', bytes.boss); await finish(app, boss.id, 'probe', probeResult(boss.id, 10));
  const charge = await upload(app, p.id, '보스 돌진.mp4', bytes.charge); await finish(app, charge.id, 'probe', probeResult(charge.id, 10));
  const music = await upload(app, p.id, 'theme.wav', bytes.music); await finish(app, music.id, 'probe', probeResult(music.id, 30));
  const spare = await upload(app, p.id, 'unused.mp4', Buffer.from('unused')); await finish(app, spare.id, 'probe', probeResult(spare.id, 5));
  expect((await batch(app, p.id, [
    { op: 'marker.set_beat_grid', args: { bpm: 120, offset_frame: 0, bars: 4 } },
    { op: 'cut.add', args: { id: 'c1', media: boss.id, src_in_t: t(0), src_out_t: t(1), seq_in: 0 } },
    { op: 'cut.add', args: { id: 'c2', media: charge.id, src_in_t: t(2), src_out_t: t(3), seq_in: 50 } },
    { op: 'cut.slip', target_id: 'c2', args: { delta_t: t(1, 2) } },
    { op: 'slate.add', args: { id: 's1', bg: '#336699', slot: { from_marker: 0, to_marker: 2 }, text: { KO: '오프닝', EN: 'Opening' } } },
    { op: 'audio.add_clip', args: { id: 'a1', track: 'music', media: music.id, seq_in: 0, seq_out: 100, level_db: -3 } },
    { op: 'text.add', args: { id: 'k1', lang: 'KO', seq_in: 0, seq_out: 25, text: '안녕' } },
    { op: 'output.upsert', args: { name: 'main', lang: 'KO' } },
  ])).statusCode).toBe(200);
  return { p, boss, charge, music };
}

const summaryUrl = (id: string) => `/api/projects/${id}/premiere_export`;
const zipUrl = (id: string) => `${summaryUrl(id)}.zip`;

describe('Premiere 내보내기', () => {
  it('요약은 쓴 원본의 수와 총 크기, 슬레이트 수를 돌려준다', async () => {
    const app = setup(); const { p } = await seeded(app);
    const summary = await call(app, 'GET', summaryUrl(p.id));
    expect(summary.statusCode).toBe(200);
    expect(summary.json()).toMatchObject({ sources: 3, size: bytes.boss.length + bytes.charge.length + bytes.music.length, slates: 2, empty: false, blocked: [] });
  });

  it.skipIf(skipPictures)('zip은 XML, 원본, 슬레이트 그림, 자막을 압축 없이 담고 Content-Length가 본문과 같다', async () => {
    const app = setup(); const { p } = await seeded(app);
    const response = await call(app, 'GET', zipUrl(p.id));
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/zip');
    expect(response.headers['x-accel-buffering']).toBe('no');
    expect(Number(response.headers['content-length'])).toBe(response.rawPayload.length);
    const root = '프리미어_ 보스_전투_';
    expect(decodeURIComponent(String(response.headers['content-disposition']).split("''")[1])).toBe(`${root}.zip`);

    const entries = readZip(response.rawPayload); const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
    expect([...byName.keys()].sort()).toEqual([
      `${root}/${root}.xml`, `${root}/media/boss rush.mp4`, `${root}/media/theme.wav`, `${root}/media/slate-01-EN.png`, `${root}/media/slate-01-KO.png`, `${root}/media/title-01-KO.png`, `${root}/media/보스 돌진.mp4`, `${root}/subtitles/KO.srt`,
    ].sort());
    expect(byName.get(`${root}/media/boss rush.mp4`)).toEqual(bytes.boss);
    expect(byName.get(`${root}/media/보스 돌진.mp4`)).toEqual(bytes.charge);
    expect(byName.get(`${root}/media/theme.wav`)).toEqual(bytes.music);
    expect(byName.get(`${root}/subtitles/KO.srt`)!.toString('utf8')).toContain('안녕');

    const xml = byName.get(`${root}/${root}.xml`)!.toString('utf8');
    const referenced = [...xml.matchAll(/<pathurl>media\/([^<]*)<\/pathurl>/g)].map((match) => decodeURIComponent(match[1])).sort();
    expect(referenced).toEqual(entries.map((entry) => entry.name).filter((name) => name.includes('/media/')).map((name) => name.split('/media/')[1]).sort());
    expect(xml).toContain('<pproTicksIn>');
  });

  it.skipIf(skipPictures)('전체와 XML만은 Content-Length가 본문 길이와 같고 XML만에는 원본이 없으며 XML은 전체와 같다', async () => {
    const app = setup(); const { p } = await seeded(app);
    const root = '프리미어_ 보스_전투_';
    const [full, only] = await Promise.all(['full', 'xml'].map((mode) => call(app, 'GET', `${zipUrl(p.id)}?mode=${mode}`)));
    for (const response of [full, only]) {
      expect(response.statusCode).toBe(200);
      expect(Number(response.headers['content-length'])).toBe(response.rawPayload.length);
    }
    expect(decodeURIComponent(String(only.headers['content-disposition']).split("''")[1])).toBe(`${root} (XML).zip`);
    expect(decodeURIComponent(String(full.headers['content-disposition']).split("''")[1])).toBe(`${root}.zip`);
    const names = readZip(only.rawPayload).map((entry) => entry.name).sort();
    expect(names).toEqual([`${root}/${root}.xml`, `${root}/media/slate-01-EN.png`, `${root}/media/slate-01-KO.png`, `${root}/media/title-01-KO.png`, `${root}/subtitles/KO.srt`].sort());
    const xmlOf = (response: typeof full) => readZip(response.rawPayload).find((entry) => entry.name === `${root}/${root}.xml`)!.data;
    expect(xmlOf(only).equals(xmlOf(full))).toBe(true);
    expect((await call(app, 'GET', `${zipUrl(p.id)}?mode=nonsense`)).statusCode).toBe(400);
    expect(readZip((await call(app, 'GET', zipUrl(p.id))).rawPayload).some((entry) => entry.name.endsWith('/boss rush.mp4'))).toBe(true);
  });

  it('레이아웃 배경으로만 쓴 원본은 요약과 zip 어디에도 들지 않는다', async () => {
    const app = setup(); const { p, boss } = await seeded(app);
    const backdrop = await upload(app, p.id, 'backdrop.mp4', Buffer.from('backdrop-'.repeat(1000))); await finish(app, backdrop.id, 'probe', probeResult(backdrop.id, 10));
    const layout = { preset: 'full', bg: { kind: 'media', media: backdrop.id }, panels: [{ rect: [0, 0, 1080, 1920], crop: { cx: 0.5, cy: 0.5, h: 1 } }] };
    expect((await batch(app, p.id, [{ op: 'cut.add', args: { id: 'c9', media: boss.id, src_in_t: t(0), src_out_t: t(1), seq_in: 200, layout } }])).statusCode).toBe(200);
    expect((await call(app, 'GET', summaryUrl(p.id))).json()).toMatchObject({ sources: 3, size: bytes.boss.length + bytes.charge.length + bytes.music.length });
    expect(readZip((await call(app, 'GET', zipUrl(p.id))).rawPayload).some((entry) => entry.name.endsWith('/backdrop.mp4'))).toBe(false);
  });

  it('요약의 쓴 부분만 예상 크기는 자를 원본만 줄고 통째로 담을 원본은 실제 크기다', async () => {
    const app = setup(); const { p } = await seeded(app);
    const summary = (await call(app, 'GET', summaryUrl(p.id))).json();
    expect(summary.size).toBe(bytes.boss.length + bytes.charge.length + bytes.music.length);
    expect(summary.trimmed_size).toBeLessThan(summary.size);
    expect(summary.trimmed_size).toBe(Math.round(bytes.boss.length * (6 + 2) / 10) + bytes.charge.length + bytes.music.length);
  });

  it.skipIf(skipPictures)('슬레이트 그림은 시퀀스 크기이고 가장자리는 배경색, 가운데에는 글자 화소가 있다', async () => {
    const app = setup(); const { p } = await seeded(app);
    const zip = readZip((await call(app, 'GET', zipUrl(p.id))).rawPayload);
    const png = zip.find((entry) => entry.name.endsWith('slate-01-KO.png'))!.data;
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: png, maxBuffer: 1080 * 1920 * 3 * 2 });
    expect(raw.length).toBe(1080 * 1920 * 3);
    const pixel = (x: number, y: number) => [...raw.subarray((y * 1080 + x) * 3, (y * 1080 + x) * 3 + 3)];
    for (const [x, y] of [[0, 0], [1079, 0], [0, 1919], [1079, 1919], [540, 40]]) {
      pixel(x, y).forEach((value, index) => expect(Math.abs(value - [0x33, 0x66, 0x99][index])).toBeLessThanOrEqual(2));
    }
    let bright = 0;
    for (let y = 880; y < 1040; y++) for (let x = 400; x < 680; x++) if (pixel(x, y).every((value) => value > 240)) bright += 1;
    expect(bright).toBeGreaterThan(200);
  });

  const pngSize = (png: Buffer) => ({ w: png.readUInt32BE(16), h: png.readUInt32BE(20), colorType: png[25] });
  const alphaOf = (png: Buffer) => execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { input: png, maxBuffer: 1080 * 1920 * 4 * 2 });
  const alphaAt = (raw: Buffer, x: number, y: number) => raw[(y * 1080 + x) * 4 + 3];
  const solidIn = (raw: Buffer, x0: number, y0: number, x1: number, y1: number) => {
    let count = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (alphaAt(raw, x, y) >= 200) count += 1;
    return count;
  };

  it.skipIf(skipPictures)('글자 큐마다 투명 바탕 RGBA PNG가 하나씩 있고 자막 SRT는 그대로 있다', async () => {
    const app = setup(); const { p } = await seeded(app);
    expect((await batch(app, p.id, [
      { op: 'text.add', args: { id: 'e1', lang: 'EN', seq_in: 0, seq_out: 30, text: 'TOP', pos: [540, 400], size: 200, ass_overrides: [{ at: 0, tags: [{ name: 'fad', value: [300, 500] }] }] } },
      { op: 'text.add', args: { id: 'e2', lang: 'EN', seq_in: 10, seq_out: 40, text: 'LOW', pos: [540, 1500], size: 200 } },
      { op: 'output.upsert', args: { name: 'en', lang: 'EN', preset: 'final' } },
    ])).statusCode).toBe(200);
    const response = await call(app, 'GET', zipUrl(p.id));
    expect(response.statusCode).toBe(200);
    expect(Number(response.headers['content-length'])).toBe(response.rawPayload.length);
    const entries = readZip(response.rawPayload); const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
    const root = '프리미어_ 보스_전투_';
    const pictures = [...byName.keys()].filter((name) => name.includes('/media/title-')).sort();
    expect(pictures).toEqual([`${root}/media/title-01-EN.png`, `${root}/media/title-01-KO.png`, `${root}/media/title-02-EN.png`]);
    for (const name of pictures) expect(pngSize(byName.get(name)!)).toEqual({ w: 1080, h: 1920, colorType: 6 });
    const top = alphaOf(byName.get(`${root}/media/title-01-EN.png`)!); const low = alphaOf(byName.get(`${root}/media/title-02-EN.png`)!);
    for (const raw of [top, low]) for (const [x, y] of [[0, 0], [1079, 0], [0, 1919], [1079, 1919]]) expect(alphaAt(raw, x, y)).toBe(0);
    expect(solidIn(top, 300, 300, 780, 500)).toBeGreaterThan(200);
    expect(solidIn(top, 300, 1400, 780, 1600)).toBe(0);
    expect(solidIn(low, 300, 1400, 780, 1600)).toBeGreaterThan(200);
    expect(solidIn(low, 300, 300, 780, 500)).toBe(0);
    expect(byName.get(`${root}/${root}.xml`)!.toString('utf8')).toContain('<effectid>GraphicAndType</effectid>');
    expect(byName.get(`${root}/subtitles/EN.srt`)!.toString('utf8')).toContain('TOP');
    expect(byName.get(`${root}/subtitles/KO.srt`)!.toString('utf8')).toContain('안녕');
  });

  it.skipIf(skipPictures)('글자 큐가 150개여도 zip 응답 머리가 15초 안에 나온다', async () => {
    const app = setup(); const { p } = await seeded(app);
    const cues = Array.from({ length: 150 }, (_, n) => ({ op: 'text.add', args: { id: `t${n}`, lang: 'EN', seq_in: n * 4, seq_out: n * 4 + 30, text: `cue ${n}`, pos: [540, 300 + (n % 10) * 120], size: 90 } }));
    expect((await batch(app, p.id, cues)).statusCode).toBe(200);
    const started = Date.now();
    const response = await call(app, 'GET', zipUrl(p.id));
    expect(Date.now() - started).toBeLessThan(15000);
    expect(response.statusCode).toBe(200);
    expect(Number(response.headers['content-length'])).toBe(response.rawPayload.length);
    expect(readZip(response.rawPayload).filter((entry) => entry.name.includes('/media/title-')).length).toBe(151);
  });

  it('쓴 원본을 볼 수 없는 요청자는 까닭과 함께 거절된다', async () => {
    const app = setup(); const { p, boss } = await seeded(app);
    const other = await shorts50Project(app, '다른 프로젝트');
    const hidden = await upload(app, other.id, 'hidden.mp4', Buffer.from('hidden')); await finish(app, hidden.id, 'probe', probeResult(hidden.id, 10));
    const layout = { preset: 'full', bg: { kind: 'black' }, panels: [{ rect: [0, 0, 1080, 1920], crop: { cx: 0.5, cy: 0.5, h: 1 }, media: hidden.id }] };
    expect((await batch(app, p.id, [{ op: 'cut.add', args: { id: 'c3', media: boss.id, src_in_t: t(0), src_out_t: t(1), seq_in: 100, layout } }])).statusCode).toBe(200);
    const invite = (await call(app, 'POST', '/api/invites', { name: 'w', project_ids: [p.id] }, director)).json();
    const entered = await call(app, 'GET', new URL(invite.url).pathname, undefined, {});
    const worker = { cookie: String(entered.headers['set-cookie']).split(';')[0] };
    const blocked = await call(app, 'GET', zipUrl(p.id), undefined, worker);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ blocked: [{ id: hidden.id, reason: 'forbidden' }] });
    expect((await call(app, 'GET', summaryUrl(p.id), undefined, worker)).json().blocked).toEqual([{ id: hidden.id, reason: 'forbidden' }]);
    expect((await call(app, 'GET', zipUrl(p.id), undefined, director)).statusCode).toBe(200);
  });

  it.skipIf(skipPictures)('채널 수 없이 probe된 모노 원본은 모노 꼴로 나가고 probe에 채널 수가 남는다', async () => {
    const app = setup(); const p = await shorts50Project(app, '모노 보이스');
    const dir = mkdtempSync(join(tmpdir(), 'tempest-mono-')); const file = join(dir, 'voice.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000', '-ac', '1', file]);
    const wav = readFileSync(file); rmSync(dir, { recursive: true, force: true });
    const voice = await upload(app, p.id, 'voice.wav', wav);
    await finish(app, voice.id, 'probe', { ...probeResult(voice.id, 2), width: null, height: null, fps_num: null, fps_den: null, vfr: null, frames: null, codec: null, audio_codec: 'pcm_s16le', pts_key: null });
    expect((await batch(app, p.id, [{ op: 'audio.add_clip', args: { id: 'a1', track: 'narration', media: voice.id, seq_in: 0, seq_out: 50 } }])).statusCode).toBe(200);
    const response = await call(app, 'GET', `${zipUrl(p.id)}?mode=xml`);
    expect(response.statusCode).toBe(200);
    const xml = readZip(response.rawPayload).find((entry) => entry.name.endsWith('.xml'))!.data.toString('utf8');
    expect(xml).toContain('<channelcount>1</channelcount>');
    expect(xml.match(/premiereChannelType="mono"/g)).toHaveLength(1);
    expect(xml).not.toContain('premiereChannelType="stereo"');
    expect(JSON.parse((await mediaOf(app, voice.id)).probe).audio_channels).toBe(1);
  });

  it('보낼 컷이 없는 프로젝트는 받을 수 없다', async () => {
    const app = setup(); const p = await shorts50Project(app, '빈 프로젝트');
    expect((await call(app, 'GET', summaryUrl(p.id))).json()).toMatchObject({ sources: 0, empty: true });
    expect((await call(app, 'GET', zipUrl(p.id))).statusCode).toBe(409);
  });
});
