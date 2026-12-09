import io
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
MIB = 1024 * 1024
LONG_TITLE = '시즌 오프닝 트레일러 가편집 타임라인 재구성 세 번째 판과 그 다음 판을 위한 아주 긴 프로젝트 이름'
LONG_FILE = 'boss_rush_take03_extremely_long_camera_angle_name_for_wrapping_check_final_final.mp4'


RATE = {'num': 60000, 'den': 1001}
PROBE_KINDS = {
    'shorts50': ('숏츠 50', {'w': 1080, 'h': 1920, 'fps': {'num': 50, 'den': 1}, 'out_fps': {'num': 25, 'den': 1}}),
    'qhd': ('롱폼 QHD', {'w': 2560, 'h': 1440, 'fps': RATE, 'out_fps': RATE}),
}


class ServerProcess:
    def __init__(self, auth='dev', share=None):
        server = ROOT / 'apps/server/dist/index.js'
        web = ROOT / 'apps/web/dist/index.html'
        if not server.exists() or not web.exists():
            raise RuntimeError('apps/server/dist와 apps/web/dist를 먼저 빌드해야 합니다')
        self.owns_temp = share is None
        self.temp = share.temp if share else Path(tempfile.mkdtemp(prefix='tempest-probe-'))
        self.headers = {} if auth == 'dev' else {'authorization': 'Bearer probe-agent'}
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            self.port = sock.getsockname()[1]
        self.url = f'http://127.0.0.1:{self.port}'
        env = {
            **os.environ, 'NODE_ENV': 'test', 'PORT': str(self.port), 'HOST': '127.0.0.1', 'BASE_URL': self.url,
            'GOOGLE_CLIENT_ID': 'probe', 'GOOGLE_CLIENT_SECRET': 'probe', 'ALLOWED_EMAILS': 'probe@example.com',
            'SESSION_SECRET': 'probe-secret', 'TEMPEST_BEARER_TOKEN': 'probe-agent', 'TEMPEST_WORKER_TOKEN': 'probe-worker',
            'TEMPEST_AUTH': auth, 'TEMPEST_STORE': 'fs', 'TEMPEST_DB_FILE': str(self.temp / 'db.sqlite'),
            'TEMPEST_FS_ROOT': str(self.temp / 'objects'), 'TEMPEST_PART_SIZE': str(MIB),
        }
        self.log_path = self.temp / f'server-{auth}.log'
        self.reported = False
        self.log = open(self.log_path, 'wb')
        self.process = subprocess.Popen(['node', str(server)], cwd=ROOT / 'apps/server', env=env, stdout=self.log, stderr=subprocess.STDOUT)
        print(f'서버 PID {self.process.pid} {self.url}')
        deadline = time.time() + 120
        while True:
            try:
                urllib.request.urlopen(f'{self.url}/health', timeout=1).read()
                break
            except (urllib.error.URLError, ConnectionError):
                if self.process.poll() is not None or time.time() > deadline:
                    raise RuntimeError((self.temp / f'server-{auth}.log').read_text(errors='replace'))
                time.sleep(0.2)

    def report_death(self):
        code = self.process.poll()
        if code is None or self.reported:
            return
        self.reported = True
        self.log.flush()
        tail = self.log_path.read_text(errors='replace').splitlines()[-40:]
        print(f'서버 PID {self.process.pid} {self.url} 가 종료 코드 {code}로 이미 죽었습니다. {self.log_path.name} 끝 {len(tail)}줄:', flush=True)
        for line in tail:
            print(f'  | {line}', flush=True)

    def shutdown(self):
        self.report_death()
        self.process.terminate()
        try:
            self.process.wait(10)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(5)
        self.log.close()

    def server_close(self):
        if self.owns_temp:
            shutil.rmtree(self.temp, ignore_errors=True)

    def call(self, method, path, body=None, headers=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(f'{self.url}{path}', data=data, method=method, headers={'content-type': 'application/json', **self.headers, **(headers or {})})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.loads(response.read() or b'null')
        except urllib.error.URLError as error:
            if not isinstance(error, urllib.error.HTTPError):
                self.report_death()
            raise

    def status(self, method, path, body=None, headers=None):
        try:
            self.call(method, path, body, headers)
            return 200
        except urllib.error.HTTPError as error:
            return error.code

    def kind(self, key):
        if key not in PROBE_KINDS:
            return key
        name, sequence = PROBE_KINDS[key]
        kinds = self.call('GET', '/api/project-kinds')
        if all(item['name'] != name for item in kinds):
            self.call('PUT', '/api/project-kinds', {'kinds': [*({k: item[k] for k in ('id', 'name', 'sequence')} for item in kinds), {'name': name, 'sequence': sequence}]})
        return name

    def project(self, title, kind='longform', category='데모 게임'):
        found = [c for c in self.call('GET', '/api/categories') if c['name'] == category]
        category_id = found[0]['id'] if found else self.call('POST', '/api/categories', {'name': category})['id']
        return self.call('POST', '/api/projects', {'category_id': category_id, 'kind': self.kind(kind), 'title': title})

    def write_file(self, name, size):
        path = self.temp / 'files' / f'{time.time_ns()}' / name
        path.parent.mkdir(parents=True)
        data = os.urandom(size)
        path.write_bytes(data)
        return path, data


TILE_OVERLAYS = (
    {'rule': 'overlap', 'selector': '.tile-corner > .dur', 'why': '썸네일 위 길이 배지는 포인터를 아래 썸네일에 넘겨 가려진 것으로 재지만 위에 그린 의도한 겹침'},
    {'rule': 'overlap', 'selector': '.thumb-box:has(.tile-like) > .thumb', 'why': '썸네일 오른쪽 아래에 하트 단추를 겹쳐 둔 의도한 겹침'},
)


def allow_tile_overlays(probe):
    register = probe.state
    probe.state = lambda name, fn, *, widths=None, themes=None, allow=(): register(name, fn, widths=widths, themes=themes, allow=(*allow, *TILE_OVERLAYS))


def json_route(status, body):
    return lambda route: route.fulfill(status=status, content_type='application/json', body=json.dumps(body))


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def category_button(holder):
    return holder.get_by_role('button', name=re.compile('^대분류 '))


def category_option(listbox, name):
    return listbox.get_by_role('option', name=re.compile(rf'^{re.escape(name)}\s*\d+$'))


def pick_category(holder, name):
    category_button(holder).click()
    category_option(holder.get_by_role('listbox', name='대분류'), name).click()


SCROLLS_JS = '''() => [scrollY, ...[...document.querySelectorAll('*')].filter((el) => !el.closest('[role=listbox]'))
  .map((el, at) => [at, el.scrollTop]).filter(([, top]) => top > 0).map(([at, top]) => `${at}:${top}`)]'''


def check_opens_in_window(page, button, listbox, what, still=False):
    page.evaluate('() => window.scrollTo(0, 0)')
    check_inside_window(page, button, f'{what} 단추')
    before = page.evaluate(SCROLLS_JS)
    button.click()
    listbox.wait_for()
    page.wait_for_timeout(200)
    box = listbox.bounding_box()
    height = page.viewport_size['height']
    check(box['y'] >= -0.5 and box['y'] + box['height'] <= height + 0.5, f'{what}: 펼친 목록이 창 밖입니다: {box["y"]}~{box["y"] + box["height"]}, 창 {height}')
    if still:
        after = page.evaluate(SCROLLS_JS)
        check(after == before, f'{what}: 목록이 창 안인데 스크롤이 움직입니다: {before} -> {after}')
    page.keyboard.press('Escape')


def check_inside_window(page, locator, what):
    box = locator.bounding_box()
    width, height = page.viewport_size['width'], page.viewport_size['height']
    check(box['x'] >= -0.5 and box['y'] >= -0.5 and box['x'] + box['width'] <= width + 0.5 and box['y'] + box['height'] <= height + 0.5,
          f'{what}이 창 밖으로 나갑니다: {box} / {width}x{height}')


def near(values, tolerance=1):
    return max(values) - min(values) <= tolerance


def pixel(page, x, y):
    png = page.screenshot(clip={'x': x, 'y': y, 'width': 1, 'height': 1}, animations='allow')
    return Image.open(io.BytesIO(png)).convert('RGB').getpixel((0, 0))


def distinct(a, b, least=8):
    return max(abs(p - q) for p, q in zip(a, b)) >= least


LINES_JS = '''(el) => { const lines = (el) => { const tops = []; const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const range = document.createRange(); range.selectNodeContents(walk.currentNode);
      for (const r of range.getClientRects()) if (r.width > 0) tops.push(r.top); }
    tops.sort((a, b) => a - b); return tops.filter((top, i) => i === 0 || top - tops[i - 1] > 4).length; }; return lines(el); }'''

CHIPS_JS = '''(seg) => {
  const lines = (el) => { const tops = []; const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const range = document.createRange(); range.selectNodeContents(walk.currentNode);
      for (const r of range.getClientRects()) if (r.width > 0) tops.push(r.top); }
    tops.sort((a, b) => a - b); return tops.filter((top, i) => i === 0 || top - tops[i - 1] > 4).length; };
  const box = seg.getBoundingClientRect();
  const holder = seg.parentElement;
  const chips = [...seg.children].map(chip => {
    const b = chip.getBoundingClientRect();
    const clipped = [chip, ...chip.querySelectorAll('*')].some(el => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis');
    return {text: chip.textContent, inside: b.left >= box.left - 0.5 && b.right <= box.right + 0.5 && b.width > 0, clipped, lines: lines(chip)};
  });
  return {chips, height: box.height, holderOverflow: holder.scrollWidth - holder.clientWidth,
          pageOverflow: document.documentElement.scrollWidth - innerWidth};
}'''


def check_chips(seg, what, one_line=False):
    info = seg.evaluate(CHIPS_JS)
    check(info['pageOverflow'] <= 0 and info['holderOverflow'] <= 0, f'{what}: 가로 넘침 {info["holderOverflow"]}px')
    for chip in info['chips']:
        check(chip['inside'], f'{what}: 「{chip["text"]}」 칩이 묶음 밖으로 나갑니다')
        check(not chip['clipped'], f'{what}: 「{chip["text"]}」 글자가 말줄임 없이 잘립니다')
        check(chip['lines'] == 1, f'{what}: 「{chip["text"]}」 글자가 {chip["lines"]}줄로 끊깁니다')
    if one_line:
        check(info['height'] <= 33, f'{what}: 한 줄이 아닙니다(높이 {info["height"]})')


def check_radio_keys(page, group, what):
    radios = group.get_by_role('radio')
    count = radios.count()
    checked = [i for i in range(count) if radios.nth(i).get_attribute('aria-checked') == 'true']
    check(len(checked) == 1, f'{what}: 고른 칸이 하나가 아닙니다')
    start = checked[0]
    radios.nth(start).focus()
    inside = 'el => el.contains(document.activeElement)'
    page.keyboard.press('Shift+Tab')
    check(not group.evaluate(inside), f'{what}: Shift+Tab이 묶음 안의 다른 칸에 멈춥니다')
    page.keyboard.press('Tab')
    check(radios.nth(start).evaluate('el => el === document.activeElement'), f'{what}: Tab이 고른 칸으로 들어오지 않습니다')
    page.keyboard.press('ArrowRight')
    after = (start + 1) % count
    check(radios.nth(after).get_attribute('aria-checked') == 'true', f'{what}: 오른쪽 화살표가 다음 칸을 고르지 않습니다')
    check(radios.nth(after).evaluate('el => el === document.activeElement'), f'{what}: 오른쪽 화살표 뒤 초점이 다음 칸에 없습니다')
    page.keyboard.press('ArrowLeft')
    check(radios.nth(start).get_attribute('aria-checked') == 'true', f'{what}: 왼쪽 화살표가 앞 칸을 고르지 않습니다')
    page.keyboard.press('Tab')
    check(not group.evaluate(inside), f'{what}: 다음 Tab이 묶음을 빠져나가지 않습니다')


BOXES = '(sels) => sels.flatMap(s => [...document.querySelectorAll(s)].map(el => { const r = el.getBoundingClientRect(); return {sel: s, x: r.x, y: r.y, w: r.width, h: r.height}; }))'


def boxes(page, selectors):
    return page.evaluate(BOXES, selectors)


def check_still(before, after, what):
    moved = [(a['sel'], b, a) for a, b in zip(after, before) if any(abs(a[k] - b[k]) > 1 for k in ('x', 'y', 'w', 'h'))]
    check(len(before) == len(after) and not moved, f'{what} 알림이 뜨자 배치가 움직였습니다: {moved or (len(before), len(after))}')


def check_toast_clear(page, selectors, what):
    toast = page.locator('.toast').bounding_box()
    check(toast is not None, f'{what} 알림이 없습니다')
    width = page.viewport_size['width']
    check(toast['x'] >= 0 and toast['x'] + toast['width'] <= width + 1, f'{what} 알림이 화면 폭을 넘습니다: {toast}')
    hit = [b for b in boxes(page, selectors) if b['w'] and b['h'] and b['x'] < toast['x'] + toast['width'] and toast['x'] < b['x'] + b['w'] and b['y'] < toast['y'] + toast['height'] and toast['y'] < b['y'] + b['h']]
    check(not hit, f'{what} 알림이 가리면 안 되는 것을 덮습니다: {hit}')
    for button in page.locator('.toast button').all():
        box = button.bounding_box()
        check(box and box['x'] >= 0 and box['x'] + box['width'] <= width + 1, f'{what} 알림 단추가 화면 밖에 있습니다: {box}')


def close_menu_without_cell(page, name):
    menu = page.get_by_role('menu', name=name, exact=True)
    menu.wait_for()
    check(menu.get_by_role('menuitem', name='칸 만들기').count() == 0, f'{name} 위 우클릭에 칸 만들기가 떴습니다')
    page.keyboard.press('Escape')
