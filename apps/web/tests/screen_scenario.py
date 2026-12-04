import hashlib
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
MIB = 1024 * 1024
WIDTHS = [1440, 360]
THEMES = ['dark']
LONG_TITLE = '얼리 억세스 트레일러 가편집 타임라인 재구성 세 번째 판과 그 다음 판을 위한 아주 긴 프로젝트 이름'
POP_OVER = {'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 새 프로젝트 창이 뒤 화면을 덮는 것은 의도한 겹침'}
POP_SHADE = {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 창의 그림자가 덮은 뒤 화면 글자'}
STATUS_CONSOLE = {'rule': 'console-error', 'selector': 'console', 'why': '/api/me의 401, 403, 410 응답을 브라우저가 기록한 것. 이 상태를 보이려고 일부러 만든 응답'}
LONG_FILE = 'boss_rush_take03_extremely_long_camera_angle_name_for_wrapping_check_final_final.mp4'


class ServerProcess:
    def __init__(self):
        server = ROOT / 'apps/server/dist/index.js'
        web = ROOT / 'apps/web/dist/index.html'
        if not server.exists() or not web.exists():
            raise RuntimeError('apps/server/dist와 apps/web/dist를 먼저 빌드해야 합니다')
        self.temp = Path(tempfile.mkdtemp(prefix='tempest-probe-'))
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            self.port = sock.getsockname()[1]
        self.url = f'http://127.0.0.1:{self.port}'
        env = {
            **os.environ, 'NODE_ENV': 'test', 'PORT': str(self.port), 'HOST': '127.0.0.1', 'BASE_URL': self.url,
            'GOOGLE_CLIENT_ID': 'probe', 'GOOGLE_CLIENT_SECRET': 'probe', 'ALLOWED_EMAILS': 'probe@example.com',
            'SESSION_SECRET': 'probe-secret', 'TEMPEST_BEARER_TOKEN': 'probe-agent', 'TEMPEST_WORKER_TOKEN': 'probe-worker',
            'TEMPEST_AUTH': 'dev', 'TEMPEST_STORE': 'fs', 'TEMPEST_DB_FILE': str(self.temp / 'db.sqlite'),
            'TEMPEST_FS_ROOT': str(self.temp / 'objects'), 'TEMPEST_PART_SIZE': str(MIB),
        }
        self.log = open(self.temp / 'server.log', 'wb')
        self.process = subprocess.Popen(['node', str(server)], cwd=ROOT / 'apps/server', env=env, stdout=self.log, stderr=subprocess.STDOUT)
        print(f'서버 PID {self.process.pid} {self.url}')
        deadline = time.time() + 30
        while True:
            try:
                urllib.request.urlopen(f'{self.url}/health', timeout=1).read()
                break
            except (urllib.error.URLError, ConnectionError):
                if self.process.poll() is not None or time.time() > deadline:
                    raise RuntimeError((self.temp / 'server.log').read_text(errors='replace'))
                time.sleep(0.2)

    def shutdown(self):
        self.process.terminate()
        try:
            self.process.wait(10)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(5)
        self.log.close()

    def server_close(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def call(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(f'{self.url}{path}', data=data, method=method, headers={'content-type': 'application/json'})
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.loads(response.read() or b'null')

    def project(self, title, kind='trailer', category='엠버 앤 블레이드'):
        found = [c for c in self.call('GET', '/api/categories') if c['name'] == category]
        category_id = found[0]['id'] if found else self.call('POST', '/api/categories', {'name': category})['id']
        return self.call('POST', '/api/projects', {'category_id': category_id, 'kind': kind, 'title': title})


def json_route(status, body):
    return lambda route: route.fulfill(status=status, content_type='application/json', body=json.dumps(body))


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def write_file(server, name, size):
    path = server.temp / 'files' / f'{time.time_ns()}' / name
    path.parent.mkdir(parents=True)
    data = os.urandom(size)
    path.write_bytes(data)
    return path, data


def scenario(probe):
    server = ServerProcess()
    probe.servers.append(server)
    probe.context_options(locale='ko-KR', reduced_motion='reduce')
    seeded = {}

    def seed():
        if not seeded:
            for title, kind in [('파이널 데모', 'trailer'), ('12월 1일 홍보', 'promo_fhd'), ('EB 숏츠 #14 보스전', 'eb_shorts'), (LONG_TITLE, 'trailer')]:
                seeded[title] = server.project(title, kind)
            for title in ['12월 4일 숏츠', '12월 2일 숏츠']:
                seeded[title] = server.project(title, 'ssy_shorts', '서소영의 작업실')
            server.call('POST', '/api/categories', {'name': '빈 대분류'})
        return seeded

    def open_projects(page):
        page.goto(server.url + '/')
        page.locator('.pcard').first.wait_for()

    def login(page, ctx):
        page.route('**/api/me', json_route(401, {'error': 'Unauthorized'}))
        page.goto(server.url + '/')
        link = page.get_by_role('link', name='Google로 로그인')
        link.wait_for()
        check(link.get_attribute('href') == '/auth/google', 'Google 로그인 링크가 /auth/google로 가지 않습니다')

    def forbidden(page, ctx):
        page.route('**/api/me', json_route(403, {'error': 'Forbidden'}))
        page.goto(server.url + '/')
        page.get_by_role('heading', name='들어갈 수 없는 계정이에요').wait_for()
        check(page.get_by_role('link', name='다른 계정으로 로그인').get_attribute('href') == '/auth/google', '다른 계정 로그인 링크가 없습니다')

    def expired(page, ctx):
        page.route('**/api/me', json_route(410, {'error': 'Invite expired or not found'}))
        page.goto(server.url + '/')
        page.get_by_role('heading', name='초대 링크가 끝났어요').wait_for()

    def loading(page, ctx):
        page.route('**/api/categories', lambda route: None)
        page.goto(server.url + '/')
        page.locator('.proj .skeleton').first.wait_for()
        check(page.locator('.ptop').is_visible(), '로딩 중에 머리가 먼저 서지 않습니다')

    def load_error(page, ctx):
        calls = []
        page.route('**/api/categories', lambda route: (calls.append(1), route.fulfill(status=500, body='{}'))[1])
        page.goto(server.url + '/')
        retry = page.get_by_role('button', name='다시 시도')
        retry.wait_for()
        before = len(calls)
        retry.click()
        page.wait_for_function('() => document.querySelector(".load-error") !== null')
        page.wait_for_timeout(200)
        check(len(calls) > before, '다시 시도가 목록을 다시 부르지 않습니다')

    def empty(page, ctx):
        page.route('**/api/categories', json_route(200, []))
        page.route('**/api/projects', json_route(200, []))
        page.goto(server.url + '/')
        page.get_by_text('대분류가 없어요').wait_for()
        check(page.get_by_role('button', name='대분류 만들기').count() == 1, '빈 목록에 대분류 만들기가 없습니다')

    def projects(page, ctx):
        seed()
        open_projects(page)
        heads = page.locator('.pg-t').all_inner_texts()
        check({'엠버 앤 블레이드', '서소영의 작업실', '빈 대분류'} <= set(heads), f'대분류 묶음이 다릅니다: {heads}')
        check(page.get_by_role('button', name='새 프로젝트').is_visible(), '새 프로젝트 단추가 없습니다')
        check(page.get_by_role('button', name='대분류 이름 바꾸기').count() >= 3, '대분류 이름 바꾸기가 없습니다')
        page.locator('.seg button', has_text='서소영 숏츠').click()
        check(page.locator('.pcard').count() == 2, '종류 거르기가 동작하지 않습니다')
        page.locator('.seg button', has_text='전체').click()

    def worker(page, ctx):
        seed()
        page.route('**/api/me', json_route(200, {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}))
        open_projects(page)
        for name in ['새 프로젝트', '대분류 만들기', '대분류 이름 바꾸기', '프로젝트 이름 바꾸기']:
            check(page.get_by_role('button', name=name, exact=True).count() == 0, f'작업자에게 {name} 단추가 보입니다')

    def new_project(page, ctx):
        seed()
        open_projects(page)
        opener = page.get_by_role('button', name='새 프로젝트')
        opener.click()
        name = page.get_by_role('textbox', name='프로젝트 이름')
        check(name.evaluate('el => el === document.activeElement'), '새 프로젝트 창의 첫 초점이 이름 칸이 아닙니다')
        page.keyboard.press('Escape')
        check(page.locator('.pop').count() == 0, 'Esc로 창이 닫히지 않습니다')
        check(opener.evaluate('el => el === document.activeElement'), '닫은 뒤 초점이 새 프로젝트 단추로 돌아가지 않습니다')
        opener.click()
        title = f'프로브 프로젝트 {ctx["width"]}'
        name.fill(title)
        page.keyboard.press('Tab')
        focused = page.evaluate('() => document.activeElement.closest(".pop") !== null')
        check(focused, 'Tab이 창 밖으로 나갑니다')
        page.get_by_role('radio', name='EB 숏츠', exact=True).click()
        name.press('Enter')
        page.locator('.pcard', has_text=title).wait_for()
        check(page.locator('.pop').count() == 0, '만든 뒤 창이 닫히지 않습니다')
        opener.click()
        page.get_by_role('textbox', name='프로젝트 이름').fill('새 숏츠')

    def rename(page, ctx):
        target = server.project(f'이름 바꿀 프로젝트 {ctx["width"]}')
        open_projects(page)
        editing = page.locator('.pcard').filter(has=page.get_by_role('textbox', name='프로젝트 이름'))
        page.locator('.pcard', has_text=target['title']).get_by_role('button', name='프로젝트 이름 바꾸기').click()
        box = editing.get_by_role('textbox', name='프로젝트 이름')
        check(box.evaluate('el => el === document.activeElement'), '이름 칸에 초점이 없습니다')
        check(box.input_value() == target['title'], '이름 칸에 지금 이름이 없습니다')
        box.fill('바뀌지 않아야 함')
        box.press('Escape')
        check(page.get_by_role('textbox', name='프로젝트 이름').count() == 0, 'Esc로 편집이 닫히지 않습니다')
        opener = page.locator('.pcard', has_text=target['title']).get_by_role('button', name='프로젝트 이름 바꾸기')
        check(opener.evaluate('el => el === document.activeElement'), 'Esc 뒤 초점이 이름 바꾸기 단추로 돌아가지 않습니다')
        opener.click()
        new_title = f'바꾼 이름 {ctx["width"]}'
        box.fill(new_title)
        box.press('Enter')
        page.locator('.pcard', has_text=new_title).wait_for()
        check(any(p['title'] == new_title for p in server.call('GET', '/api/projects')), '서버에 바뀐 이름이 없습니다')
        renamed = page.locator('.pcard', has_text=new_title).get_by_role('button', name='프로젝트 이름 바꾸기')
        check(renamed.evaluate('el => el === document.activeElement'), '저장 뒤 초점이 이름 바꾸기 단추로 돌아가지 않습니다')
        renamed.click()
        page.evaluate('() => window.scrollTo(0, 0)')

    def resize(page, ctx):
        seed()
        open_projects(page)
        columns = lambda: page.locator('.proj-grid').first.evaluate('el => getComputedStyle(el).gridTemplateColumns.split(" ").length')
        wide = columns()
        page.get_by_role('searchbox', name='프로젝트 찾기').fill('숏츠')
        page.set_viewport_size({'width': 360, 'height': 1000})
        page.wait_for_timeout(100)
        check(columns() < wide, '좁은 폭에서 열 수가 줄지 않습니다')
        check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 가로 넘침이 생깁니다')
        check(page.get_by_role('searchbox', name='프로젝트 찾기').input_value() == '숏츠', '폭을 바꾸자 입력이 사라집니다')
        page.set_viewport_size({'width': ctx['width'], 'height': 1000})

    def upload_page(page, kind='trailer'):
        target = server.project(f'올리기 {time.time_ns()}', kind)
        page.goto(f'{server.url}/p/{target["id"]}')
        page.get_by_role('button', name='파일 고르기').wait_for()
        return target

    def uploading(page, ctx):
        released = []

        def hold(route):
            if not released:
                released.append(1)
                route.continue_()

        page.route('**/blob/object?*', hold)
        upload_page(page)
        files = [write_file(server, LONG_FILE, 3 * MIB)[0], write_file(server, 'field_night_run_05.mp4', 2 * MIB)[0], write_file(server, 'arena_duel_take12.mov', MIB + 5)[0]]
        page.locator('input[type=file]').set_input_files([str(path) for path in files])
        page.locator('.up-row', has_text=LONG_FILE).get_by_text('조각 1 / 3').wait_for()
        check(page.locator('.up-row', has_text='arena_duel_take12.mov').get_by_text('차례 기다리는 중').count() == 1, '셋째 파일이 차례를 기다리지 않습니다')

    def failed(page, ctx):
        page.route('**/blob/object?*', lambda route: route.abort('failed'))
        target = upload_page(page)
        path, _ = write_file(server, 'skill_fx_0412.mp4', MIB)
        page.locator('input[type=file]').set_input_files(str(path))
        row = page.locator('.up-row', has_text='skill_fx_0412.mp4')
        row.get_by_role('button', name='다시 시도').wait_for(timeout=20000)
        page.unroute('**/blob/object?*')
        row.get_by_role('button', name='다시 시도').click()
        row.locator('.badge.ok').wait_for(timeout=20000)
        check(any(m['status'] == 'uploaded' for m in server.call('GET', f'/api/media?project_id={target["id"]}')), '다시 시도 뒤 올림이 끝나지 않았습니다')
        page.route('**/blob/object?*', lambda route: route.abort('failed'))
        path, _ = write_file(server, 'town_walk_A_01.mp4', MIB)
        page.locator('input[type=file]').set_input_files(str(path))
        page.locator('.up-row', has_text='town_walk_A_01.mp4').get_by_role('button', name='다시 시도').wait_for(timeout=20000)

    def mismatch(page, ctx):
        page.route('**/api/media/upload_complete', json_route(409, {'error': 'Checksum or size mismatch'}))
        upload_page(page)
        path, _ = write_file(server, 'cutscene_gate_02.mov', MIB)
        page.locator('input[type=file]').set_input_files(str(path))
        page.locator('.up-row', has_text='cutscene_gate_02.mov').get_by_text('올리는 동안 파일이 바뀌었어요').wait_for(timeout=20000)

    def resume(page, ctx):
        target = server.project(f'이어 올리기 {time.time_ns()}', 'eb_shorts')
        resumed, data = write_file(server, 'boss_rush_take03.mp4', 3 * MIB)
        stalled, _ = write_file(server, 'dragon_flyby_v2.mp4', 2 * MIB)
        allowed, held = [], []

        def first_two(route):
            if len(allowed) < 2:
                allowed.append(route.request.url)
                route.continue_()
            else:
                held.append(route)

        tab = page.context.new_page()
        tab.route('**/blob/object?*', first_two)
        tab.goto(f'{server.url}/p/{target["id"]}')
        tab.locator('input[type=file]').set_input_files(str(resumed))
        tab.locator('.up-row', has_text='boss_rush_take03.mp4').get_by_text('조각 2 / 3').wait_for()
        tab.locator('input[type=file]').set_input_files(str(stalled))
        tab.locator('.up-row', has_text='dragon_flyby_v2.mp4').get_by_text('조각 0 / 2').wait_for()
        for route in held:
            route.abort('connectionclosed')
        tab.close()

        puts = []
        page.on('request', lambda request: puts.append(request.url) if request.method == 'PUT' and '/blob/object' in request.url else None)
        page.goto(f'{server.url}/p/{target["id"]}')
        page.get_by_text('멈춘 파일 2개').wait_for()
        page.locator('input[type=file]').set_input_files(str(resumed))
        row = page.locator('.up-row', has_text='boss_rush_take03.mp4')
        row.locator('.badge.ok').wait_for(timeout=20000)
        check(len(puts) == 1, f'이어 올리기에서 PUT이 {len(puts)}번 일어났습니다')
        media = [m for m in server.call('GET', f'/api/media?project_id={target["id"]}') if m['name'] == 'boss_rush_take03.mp4' and m['status'] == 'uploaded']
        check(len(media) == 1, '이어 올린 파일이 서버에 하나로 남지 않았습니다')
        check(media[0]['sha256'] == hashlib.sha256(data).hexdigest(), 'sha256이 원본과 다릅니다')
        page.get_by_text('멈춘 파일 1개').wait_for()

    for name, fn, allow in [
        ('login', login, (STATUS_CONSOLE,)), ('forbidden', forbidden, (STATUS_CONSOLE,)), ('expired', expired, (STATUS_CONSOLE,)),
        ('projects-loading', loading, ()), ('projects-error', load_error, ({'rule': 'console-error', 'selector': 'console', 'why': '실패 응답을 일부러 만든 상태'},)),
        ('projects-empty', empty, ()), ('projects', projects, ()), ('projects-worker', worker, ()),
        ('new-project', new_project, (POP_OVER, POP_SHADE)), ('rename-project', rename, ()), ('upload-active', uploading, ()),
        ('upload-failed', failed, ({'rule': 'console-error', 'selector': 'console', 'why': '조각 PUT 실패를 일부러 만든 상태'},)),
        ('upload-mismatch', mismatch, ({'rule': 'console-error', 'selector': 'console', 'why': '409 응답을 일부러 만든 상태'},)),
        ('upload-resume', resume, ()),
    ]:
        probe.state(name, fn, widths=WIDTHS, themes=THEMES, allow=allow)
    probe.state('resize', resize, widths=[1440], themes=THEMES)
