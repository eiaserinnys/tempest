import json
import time
import urllib.request
from pathlib import Path

from probe_media import ffmpeg

AGENT = {'authorization': 'Bearer probe-agent', 'x-tempest-actor': 'agent:seosoyoung'}
WORKER = {'authorization': 'Bearer probe-worker'}
FPS = 25
EDIT = 2
LONG_CUE = '눈이 그치지 않아서 소영이는 목도리를 두 번 감고 아주 오래 걸어서 언덕 너머 가로등이 켜질 때까지 돌아오지 않았다'


def render_fixture(root):
    out = Path(root) / 'fixtures' / 'render.mp4'
    if not out.exists():
        ffmpeg('-f', 'lavfi', '-i', f'testsrc2=size=180x320:rate={FPS}:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2',
               '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', str(out))
    return out


class Shorts:
    def __init__(self, env):
        self.env = env
        self.dev = env.dev
        self.google = env.google

    def doc(self, target):
        return self.dev.call('GET', f'/api/projects/{target["id"]}/doc')

    def batch(self, target, ops, server=None, headers=None, tag='seed'):
        server = server or self.dev
        version = self.doc(target)['version']
        return server.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'{tag}-{time.time_ns()}', 'ops': ops}, headers)

    def project(self, ctx, name, kind='ssy_shorts', cuts=3, cues=True):
        lib = self.env.library()
        target = self.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', kind, '서소영의 작업실')
        self.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [lib['ready']['id']]})
        ops = [{'op': 'cut.add_from_scene', 'args': {'id': f'c_seed{i}', 'scene_id': lib['scenes'][i]['id']}} for i in range(cuts)]
        if cues and cuts:
            ops += [{'op': 'text.add', 'args': {'id': 't_title', 'lang': 'KO', 'seq_in': 0, 'seq_out': 60 * EDIT, 'text': '소영이의 겨울 아침', 'slot': 'title'}},
                    {'op': 'text.add', 'args': {'id': 't_cap1', 'lang': 'KO', 'seq_in': 10 * EDIT, 'seq_out': 45 * EDIT, 'text': '창문을 열자 눈이 쏟아졌다', 'slot': 'caption'}},
                    {'op': 'text.add', 'args': {'id': 't_cap2', 'lang': 'KO', 'seq_in': 50 * EDIT, 'seq_out': 90 * EDIT, 'text': LONG_CUE, 'slot': 'caption'}}]
        if ops:
            self.batch(target, ops)
        return target

    def music(self, target, name='morning_lofi_03.wav'):
        return self.env.seed.media(target, name, 'music', (self.env.seed.fixtures / 'theme.wav').read_bytes())

    def agent_draft(self, target):
        lib = self.env.library()
        music = self.music(target)
        voice = self.music(target, 'narration_take2.wav')
        ops = [{'op': 'cut.add_from_scene', 'args': {'id': f'c_ag{i}', 'scene_id': lib['scenes'][i]['id']}} for i in (3, 4)]
        ops += [{'op': 'text.add', 'args': {'id': f't_ag{i}', 'lang': 'KO', 'seq_in': (100 + i * 30) * EDIT, 'seq_out': (125 + i * 30) * EDIT, 'text': f'에이전트 자막 {i + 1}', 'slot': 'caption'}} for i in range(4)]
        ops += [{'op': 'audio.set_track', 'args': {'track': 'narration', 'kind': 'narration', 'level_db': 0}},
                {'op': 'audio.add_clip', 'args': {'id': 'a_music', 'track': 'music', 'media': music['id'], 'seq_in': 0, 'seq_out': 200 * EDIT}},
                {'op': 'audio.add_clip', 'args': {'id': 'a_voice', 'track': 'narration', 'media': voice['id'], 'seq_in': 10 * EDIT, 'seq_out': 190 * EDIT, 'atempo': 1.08}}]
        result = self.batch(target, ops, self.dev, AGENT, 'agent')
        return result['version']


def worker_call(server, path, body):
    return server.call('POST', path, body, headers=WORKER)


def claim_render(server):
    request = urllib.request.Request(f'{server.url}/api/jobs/claim', data=json.dumps({'worker_id': 'probe-render', 'kinds': ['render']}).encode(), method='POST',
                                     headers={'content-type': 'application/json', **WORKER})
    with urllib.request.urlopen(request, timeout=60) as response:
        return None if response.status == 204 else json.loads(response.read())['job']


def heartbeat(server, job, progress):
    worker_call(server, f'/api/jobs/{job["id"]}/heartbeat', {'worker_id': 'probe-render', 'progress': progress})


def finish_render(server, job, fixture, lufs=-14.1, peak=-1.6):
    key = job['args']['key']
    url = worker_call(server, f'/api/jobs/{job["id"]}/put-url', {'worker_id': 'probe-render', 'key': key})['url']
    urllib.request.urlopen(urllib.request.Request(url, data=Path(fixture).read_bytes(), method='PUT'), timeout=60).read()
    result = {'key': key, 'duration': 9.6, 'frames': 240, 'w': 1080, 'h': 1920, 'fps_num': FPS, 'fps_den': 1, 'lufs': lufs, 'peak_dbtp': peak,
              'size': 148 * 1024 * 1024, 'max_rss_mb': 512, 'elapsed_sec': 252, 'warnings': []}
    worker_call(server, f'/api/jobs/{job["id"]}/complete', {'worker_id': 'probe-render', 'result': result})


def fail_render(server, job, error):
    worker_call(server, f'/api/jobs/{job["id"]}/fail', {'worker_id': 'probe-render', 'error': error})


def claim_for(server, project_id):
    while (job := claim_render(server)) is not None:
        if job['project_id'] == project_id:
            return job
        fail_render(server, job, '다른 상태가 남긴 작업')
    raise AssertionError(f'{project_id}의 렌더 작업이 없습니다')
