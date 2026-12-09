import hashlib
import importlib.util
import json
import subprocess
import urllib.request
from pathlib import Path

FPS = 25
SCENES = [(0, 50), (50, 95), (95, 160), (160, 220), (220, 300)]
LABELS = [('보스 등장', ['액션', '보스']), ('보스 돌진', ['액션', '보스', '돌진']), ('검기 세 번', ['액션']), ('방패 막기', ['보스']), ('쓰러짐', [])]
PROBE = {'duration': 12, 'width': 1280, 'height': 720, 'fps_num': FPS, 'fps_den': 1, 'vfr': False, 'frames': 300, 'codec': 'h264',
         'has_audio': False, 'audio_codec': None, 'sample_rate': None}
PEAK_INTERVAL = 0.05
SILENT = [0] * 600


def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', *args], check=True)


def read_font(path):
    source = Path(__file__).resolve().parents[3] / 'worker/tempest_worker/fontinfo.py'
    spec = importlib.util.spec_from_file_location('tempest_fontinfo', source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.read_font(path)


def build_fixtures(root):
    out = Path(root) / 'fixtures'
    if (out / 'done').exists():
        return out
    out.mkdir(parents=True, exist_ok=True)
    vp9 = ['-c:v', 'libvpx-vp9', '-b:v', '400k', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', '-an']
    ffmpeg('-f', 'lavfi', '-i', f'testsrc2=size=320x180:rate={FPS}:duration=12', *vp9, str(out / 'proxy.webm'))
    ffmpeg('-i', str(out / 'proxy.webm'), '-vf', 'fps=1,scale=160:90', '-q:v', '5', str(out / 'thumb_%06d.jpg'))
    for index, (a, b) in enumerate(SCENES):
        ffmpeg('-ss', str(a / FPS), '-i', str(out / 'proxy.webm'), '-frames:v', str(b - a), *vp9, str(out / f'scene_{index}.webm'))
        ffmpeg('-ss', str((a + 5) / FPS), '-i', str(out / 'proxy.webm'), '-frames:v', '1', '-q:v', '5', str(out / f'scene_{index}.jpg'))
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=220:duration=30:sample_rate=8000', '-ac', '1', str(out / 'theme.wav'))
    for name in ['proxy', *(f'scene_{index}' for index in range(len(SCENES)))]:
        ffmpeg('-i', str(out / f'{name}.webm'), '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12:sample_rate=48000', '-c:v', 'copy', '-c:a', 'libopus', '-shortest', str(out / f'sound_{name}.webm'))
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:duration=12:sample_rate=48000', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', str(out / 'sound_copy.m4a'))
    (out / 'done').write_text('ok')
    return out


def short_proxy(root, seconds):
    out = Path(root) / 'fixtures' / f'short_{seconds}.webm'
    if not out.exists():
        ffmpeg('-f', 'lavfi', '-i', f'testsrc2=size=320x180:rate={FPS}:duration={seconds}', '-c:v', 'libvpx-vp9', '-b:v', '400k', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', '-an', str(out))
    return out


REEL_SKIES = [((28, 52, 92), (214, 128, 74)), ((12, 16, 36), (44, 70, 120)), ((96, 160, 190), (230, 226, 196)),
              ((64, 18, 24), (196, 70, 40)), ((20, 70, 58), (146, 188, 120)), ((70, 58, 96), (222, 150, 160))]


def draw_reel_frame(second):
    from PIL import Image, ImageDraw
    scene, step = divmod(second, 5)
    top, low = REEL_SKIES[scene % len(REEL_SKIES)]
    image = Image.new('RGB', (320, 180))
    draw = ImageDraw.Draw(image)
    for y in range(180):
        draw.line([(0, y), (320, y)], fill=tuple(round(a + (b - a) * y / 179) for a, b in zip(top, low)))
    draw.ellipse([30 + scene * 21 % 220, 22, 70 + scene * 21 % 220, 62], fill=(250, 236, 200))
    ridge = [(0, 180), *((x, 118 - ((x // 40 + scene) % 3) * 18) for x in range(0, 361, 40)), (320, 180)]
    draw.polygon(ridge, fill=tuple(c // 3 for c in low))
    x = 40 + step * 52
    draw.rectangle([x, 96, x + 24, 150], fill=(16, 16, 20))
    draw.ellipse([x + 2, 72, x + 22, 94], fill=(16, 16, 20))
    return image


def long_reel(root, seconds):
    out = Path(root) / 'fixtures' / f'reel_{seconds}'
    video = out / 'reel.webm'
    thumbs = [out / f'frame_{t:06d}.jpg' for t in range(seconds)]
    if not video.exists():
        out.mkdir(parents=True, exist_ok=True)
        for t, path in enumerate(thumbs):
            draw_reel_frame(t).save(path, quality=88)
        ffmpeg('-framerate', '1', '-start_number', '0', '-i', str(out / 'frame_%06d.jpg'), '-vf', f'fps={FPS}', '-c:v', 'libvpx-vp9', '-b:v', '300k', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', '-an', str(video))
    return video, thumbs


class Worker:
    def __init__(self, server, fixtures):
        self.server = server
        self.fixtures = fixtures
        self.plans = {}
        self.proxies = {}
        self.lengths = {}
        self.reels = {}
        self.tempos = {}
        self.peaks = {}
        self.peaking = {}
        self.detecting = {}
        self.clipping = {}

    def call(self, path, body):
        return self.server.call('POST', path, body, headers={'authorization': 'Bearer probe-worker'})

    def put(self, job, key, path):
        url = self.call(f'/api/jobs/{job["id"]}/put-url', {'worker_id': 'probe', 'key': key})['url']
        request = urllib.request.Request(url, data=Path(path).read_bytes(), method='PUT')
        urllib.request.urlopen(request, timeout=60).read()
        return key

    def complete(self, job, result):
        self.call(f'/api/jobs/{job["id"]}/complete', {'worker_id': 'probe', 'result': result})

    def drain(self):
        held = set()
        while True:
            request = urllib.request.Request(f'{self.server.url}/api/jobs/claim', data=json.dumps({'worker_id': 'probe', 'kinds': ['probe', 'thumbs', 'music_analyze', 'proxy', 'scene_detect', 'scene_clip', 'font_probe', 'peaks', 'audio_proxy']}).encode(),
                                             method='POST', headers={'content-type': 'application/json', 'authorization': 'Bearer probe-worker'})
            with urllib.request.urlopen(request, timeout=60) as response:
                if response.status == 204:
                    return
                job = json.loads(response.read())['job']
            if job['id'] in held:
                return
            self.run(job, held)

    def run(self, job, held):
        media = job['media_id']
        plan = self.plans.get(media, 'ready')
        kind = job['kind']
        f = self.fixtures
        voice = 'sound_' if plan == 'sound' else ''
        probed = {**PROBE, 'has_audio': True, 'audio_codec': 'opus', 'sample_rate': 48000} if plan == 'sound' else PROBE
        if plan == 'failed' and kind == 'probe':
            self.call(f'/api/jobs/{job["id"]}/fail', {'worker_id': 'probe', 'error': 'ffprobe가 읽지 못함'})
        elif kind == 'font_probe':
            path = f / f'font_{media}'
            urllib.request.urlretrieve(job['inputs']['source'], path)
            self.complete(job, read_font(path))
        elif kind == 'probe':
            length = self.lengths.get(media)
            self.complete(job, {**PROBE, 'duration': 30} if plan == 'music' else {**PROBE, 'duration': length, 'frames': round(length * FPS)} if length else probed)
        elif kind == 'peaks' and self.peaks.get(media) == 'hold':
            self.call(f'/api/jobs/{job["id"]}/heartbeat', {'worker_id': 'probe', 'progress': 0.4})
            self.peaking[media] = job
            held.add(job['id'])
        elif kind == 'peaks' and self.peaks.get(media) == 'fail':
            self.call(f'/api/jobs/{job["id"]}/fail', {'worker_id': 'probe', 'error': '소리를 읽지 못함'})
        elif kind == 'peaks':
            self.complete(job, {'interval': PEAK_INTERVAL, 'peaks': self.peaks.get(media, SILENT)})
        elif kind == 'audio_proxy':
            if plan == 'sound':
                self.complete(job, {'key': self.put(job, f'proxy/{media}.copy.m4a', f / 'sound_copy.m4a')})
            else:
                held.add(job['id'])
        elif kind == 'music_analyze':
            self.complete(job, {'bpm': self.tempos.get(media, 107), 'offset': 0.2, 'beats': [], 'bars': [], 'beats_per_bar': 4})
        elif kind == 'thumbs' and media in self.reels:
            thumbs = self.reels[media][1]
            for t, path in enumerate(thumbs):
                self.put(job, f'thumb/{media}/{t:06d}.jpg', path)
            self.complete(job, {'prefix': f'thumb/{media}/', 'count': len(thumbs), 'interval': 1})
        elif kind == 'thumbs':
            for t in range(12):
                self.put(job, f'thumb/{media}/{t:06d}.jpg', f / f'thumb_{t + 1:06d}.jpg')
            self.complete(job, {'prefix': f'thumb/{media}/', 'count': 12, 'interval': 1})
        elif kind == 'proxy' and plan == 'processing':
            self.call(f'/api/jobs/{job["id"]}/heartbeat', {'worker_id': 'probe', 'progress': 0.4})
            held.add(job['id'])
        elif kind == 'proxy':
            key = self.put(job, f'proxy/{media}.webm', self.proxies.get(media, f / f'{voice}proxy.webm'))
            self.complete(job, {'key': key, 'width': 320, 'height': 180, 'fps_num': FPS, 'fps_den': 1, 'frames': round(self.lengths[media] * FPS) if media in self.lengths else 300})
        elif kind == 'scene_detect' and plan == 'detecting':
            self.call(f'/api/jobs/{job["id"]}/heartbeat', {'worker_id': 'probe', 'progress': 0.4})
            self.detecting[media] = job
            held.add(job['id'])
        elif kind == 'scene_detect' and media in self.reels:
            seconds = len(self.reels[media][1])
            self.complete(job, {'scenes': [{'in_frame': t * FPS, 'out_frame': min(seconds, t + 5) * FPS} for t in range(0, seconds, 5)]})
        elif kind == 'scene_detect':
            scenes = [] if plan == 'no-scenes' else [{'in_frame': a, 'out_frame': b} for a, b in SCENES]
            self.complete(job, {'scenes': scenes})
        elif kind == 'scene_clip' and plan == 'clipping':
            self.call(f'/api/jobs/{job["id"]}/heartbeat', {'worker_id': 'probe', 'progress': 0.4})
            self.clipping.setdefault(media, []).append(job)
            held.add(job['id'])
        elif kind == 'scene_clip' and media in self.reels:
            video, thumbs = self.reels[media]
            scene, args = job['args']['scene_id'], job['args']
            key = self.put(job, f'scene/{scene}.webm', video)
            thumb = self.put(job, f'scene/{scene}.jpg', thumbs[args['in_frame'] // FPS + 1])
            self.complete(job, {'key': key, 'thumb_key': thumb, 'frames': args['out_frame'] - args['in_frame']})
        elif kind == 'scene_clip':
            self.complete(job, self.clip(job, voice))

    def clip(self, job, voice=''):
        args = job['args']
        index = next((i for i, (a, _) in enumerate(SCENES) if a >= args['in_frame']), 0)
        scene = args['scene_id']
        key = self.put(job, f'scene/{scene}.webm', self.fixtures / f'{voice}scene_{index}.webm')
        thumb = self.put(job, f'scene/{scene}.jpg', self.fixtures / f'scene_{index}.jpg')
        return {'key': key, 'thumb_key': thumb, 'frames': args['out_frame'] - args['in_frame']}

    def complete_on(self, watched, job, result):
        watched.call('POST', f'/api/jobs/{job["id"]}/complete', {'worker_id': 'probe', 'result': result}, headers={'authorization': 'Bearer probe-worker'})

    def finish_detect(self, media, watched):
        self.plans[media] = 'clipping'
        self.complete_on(watched, self.detecting.pop(media), {'scenes': []})
        self.drain()

    def finish_peaks(self, media, peaks, watched):
        self.complete_on(watched, self.peaking.pop(media), {'interval': PEAK_INTERVAL, 'peaks': peaks})

    def finish_clips(self, media, watched):
        for job in self.clipping.pop(media):
            self.complete_on(watched, job, self.clip(job))


def upload(server, project_id, name, data):
    started = server.call('POST', '/api/media/upload_init', {'project_id': project_id, 'name': name, 'size': len(data)})
    size = started['part_size']
    etags = []
    for part in started['part_urls']:
        chunk = data[(part['part_number'] - 1) * size:part['part_number'] * size]
        request = urllib.request.Request(part['url'], data=chunk, method='PUT')
        with urllib.request.urlopen(request, timeout=60) as response:
            etags.append({'part_number': part['part_number'], 'etag': response.headers['etag']})
    return server.call('POST', '/api/media/upload_complete', {'upload_id': started['upload_id'], 'etags': etags, 'sha256': hashlib.sha256(data).hexdigest()})


def label_scenes(server, media):
    scenes = server.call('GET', f'/api/media/{media["id"]}/scenes')
    version = server.call('GET', f'/api/projects/{media["project_id"]}/doc')['version']
    ops = [{'op': 'scene.label', 'target_id': s['id'], 'expected_rev': s['rev'], 'args': {'label': label, 'tags': tags}} for s, (label, tags) in zip(scenes, LABELS)]
    server.call('POST', f'/api/projects/{media["project_id"]}/batch', {'base_version': version, 'batch_id': f'label-{media["id"]}', 'ops': ops})
    return server.call('GET', f'/api/media/{media["id"]}/scenes')


class Seed:
    def __init__(self, dev, google):
        self.dev = dev
        self.google = google
        self.fixtures = build_fixtures(dev.temp)
        self.worker = Worker(google, self.fixtures)

    def media(self, project, name, plan='ready', data=None, proxy=None, seconds=None, bpm=None, reel=None, peaks=None):
        item = upload(self.dev, project['id'], name, data or f'{name}-{project["id"]}'.encode() * 64)
        self.worker.plans[item['id']] = plan
        if peaks:
            self.worker.peaks[item['id']] = peaks
        if bpm:
            self.worker.tempos[item['id']] = bpm
        if seconds:
            self.worker.lengths[item['id']] = seconds
            proxy = short_proxy(self.dev.temp, seconds)
        if reel:
            self.worker.lengths[item['id']] = reel
            self.worker.reels[item['id']] = long_reel(self.dev.temp, reel)
            proxy = self.worker.reels[item['id']][0]
        if proxy:
            self.worker.proxies[item['id']] = proxy
        self.worker.drain()
        return item

    def library(self, category):
        main = self.dev.project('파이널 데모', 'longform', category)
        other = self.dev.project('시즌 오프닝', 'longform', category)
        ready = self.media(main, 'boss_rush_take03.mp4')
        scenes = label_scenes(self.dev, ready)
        self.media(other, 'field_night_run_05.mp4', 'processing')
        self.media(other, 'broken_upload_take01.mp4', 'failed')
        bare = self.media(main, 'town_walk_A_01.mp4', 'no-scenes')
        return {'main': main, 'other': other, 'ready': ready, 'scenes': scenes, 'bare': bare}

    def timeline(self, project, scenes=None, cuts=0, grid=True):
        music = self.media(project, 'theme_b_rough_mix.wav', 'music', (self.fixtures / 'theme.wav').read_bytes())
        ops = []
        if grid:
            ops += [{'op': 'audio.add_clip', 'args': {'id': 'a_music', 'track': 'music', 'media': music['id'], 'seq_in': 0, 'seq_out': 30 * 60000 // 1001}},
                    {'op': 'marker.set_beat_grid', 'args': {'source': music['id']}}]
        ops += [{'op': 'cut.add_from_scene', 'args': {'id': f'c_seed{i}', 'scene_id': scenes[i]['id'], 'slot': {'from_marker': i * 4, 'to_marker': i * 4 + 4}}} for i in range(cuts)]
        if ops:
            version = self.dev.call('GET', f'/api/projects/{project["id"]}/doc')['version']
            self.dev.call('POST', f'/api/projects/{project["id"]}/batch', {'base_version': version, 'batch_id': f'seed-{project["id"]}', 'ops': ops})
        return music
