import json
import time
import urllib.request
from pathlib import Path

from probe_media import ffmpeg
from probe_support import ROOT

AGENT = {'authorization': 'Bearer probe-agent', 'x-tempest-actor': 'agent:seosoyoung'}
WORKER = {'authorization': 'Bearer probe-worker'}
FPS = 25
EDIT = 2
LONG_CUE = '눈이 그치지 않아서 소영이는 목도리를 두 번 감고 아주 오래 걸어서 언덕 너머 가로등이 켜질 때까지 돌아오지 않았다'


FONT = ROOT / 'worker/tempest_worker/fonts/Gaegu-Bold.ttf'
ASS_TITLE = '눈 오는 겨울 마을'
ASS_LEFT = '왼쪽 아래 첫 대사'
ASS_SUB = '가운데 아래 둘째 대사'
ASS_SOURCE = '출처: 작업실 예시 기록'
ASS_STYLES = (
    ('Title', 122, '&H00FFFFFF', '&H00000000', '&H64000000', -1, 1, 11, 2, 8, 20, 20, 22),
    ('TitleFill', 122, '&H00FFFFFF', '&H00FFFFFF', '&H00000000', -1, 1, 1, 0, 8, 20, 20, 22),
    ('SubLeft', 74, '&H00FFFFFF', '&H00000000', '&H78000000', 0, 1, 8, 2, 1, 46, 535, 345),
    ('Sub', 74, '&H00FFFFFF', '&H00000000', '&H78000000', 0, 1, 8, 2, 2, 36, 36, 256),
    ('Src', 34, '&H00E8ECEF', '&H9610161C', '&H9610161C', 0, 3, 8, 0, 2, 36, 36, 178),
)
ASS_LINES = (
    (0, '0:00:00.00', '0:00:06.00', 'Title', ASS_TITLE + r'\N{\c&H004AE8FF&}작업실의 첫날'),
    (1, '0:00:00.00', '0:00:06.00', 'TitleFill', ASS_TITLE + r'\N{\c&H004AE8FF&\3c&H004AE8FF&}작업실의 첫날'),
    (1, '0:00:00.00', '0:00:01.00', 'SubLeft', ASS_LEFT.replace(' 첫', r'\N첫')),
    (1, '0:00:01.00', '0:00:03.00', 'Sub', ASS_SUB),
    (1, '0:00:01.00', '0:00:03.00', 'Src', ASS_SOURCE),
)


def ass_text():
    styles = [f'Style: {name},Gaegu-Bold,{size},{color},{color},{outline_color},{back},{bold},0,0,0,100,100,0,0,{border},{outline},{shadow},{align},{left},{right},{vertical},1'
              for name, size, color, outline_color, back, bold, border, outline, shadow, align, left, right, vertical in ASS_STYLES]
    lines = [f'Dialogue: {layer},{start},{end},{style},,0,0,0,,{text}' for layer, start, end, style, text in ASS_LINES]
    return '\n'.join(['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1080', 'PlayResY: 1920', 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', '',
                      '[V4+ Styles]', 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
                      *styles, '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', *lines, ''])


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

    def project(self, ctx, name, kind='shorts50', cuts=3, cues=True):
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

    def ass_project(self, ctx, name):
        target = self.project(ctx, name, cues=False)
        self.env.seed.media(target, 'Gaegu-Bold.ttf', data=FONT.read_bytes())
        self.batch(target, [{'op': 'track.add_video', 'args': {}},
                            {'op': 'cut.add', 'args': {'id': 'c_over', 'media': self.env.library()['ready']['id'], 'track': 2, 'seq_in': 5 * EDIT,
                                                       'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 1, 'den': 2}}}])
        self.dev.call('POST', f'/api/projects/{target["id"]}/texts/import_ass', {'lang': 'KO', 'ass': ass_text(), 'base_version': self.doc(target)['version']})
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
