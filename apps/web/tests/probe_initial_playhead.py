import argparse
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from probe_editor import open_editor
from probe_media import Seed
from probe_shorts import open_shorts
from probe_support import ServerProcess, check

LEAD = 48
WIDTHS = {1440: 1000, 390: 844}
SETTLED_JS = '''() => {
  const video = document.querySelector('.pv-video.on');
  return (!video || (video.readyState >= 2 && !video.seeking)) && [...document.images].every((image) => image.complete);
}'''
SCREENS = {
    'editor': {'kind': 'longform', 'open': open_editor, 'clip': '.clip.cut', 'clock': '.pv-head .tc', 'zero': '00:00:00:00', 'head': '.tl-playhead', 'ruler': '.tl-ruler'},
    'shorts': {'kind': 'shorts50', 'open': open_shorts, 'clip': '.stl', 'clock': '.mon-top .tc', 'zero': '0:00.00', 'head': '.stl .playhead', 'ruler': '.stl .lane.ruler'},
}


class Env:
    def __init__(self, dev, google):
        self.dev = dev
        self.seed = Seed(dev, google)


def late_start(env, name, kind):
    target = env.dev.project(f'앞이 빈 {name}', kind, '첫 재생 위치 시험')
    media = env.seed.media(target, 'late_start_take01.mp4')
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    cut = {'id': 'c_late', 'media': media['id'], 'src_in_t': {'num': 1, 'den': 1}, 'src_out_t': {'num': 4, 'den': 1}, 'seq_in': LEAD}
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'late-{time.time_ns()}', 'ops': [{'op': 'cut.add', 'args': cut}]})
    stored = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['cuts']
    check([c['seq_in'] for c in stored] == [LEAD], f'첫 컷이 {LEAD}프레임에서 시작하지 않습니다: {stored}')
    return target


def settle(page, screen):
    page.locator(screen['clip']).first.wait_for()
    page.locator(screen['head']).wait_for(state='attached')
    page.wait_for_timeout(500)
    page.wait_for_function(SETTLED_JS)
    page.wait_for_timeout(300)


def read(page, screen):
    head = page.locator(screen['head']).bounding_box()
    ruler = page.locator(screen['ruler']).bounding_box()
    return {
        'frame': page.locator('.pv-stage').get_attribute('data-frame'),
        'clock': page.locator(screen['clock']).inner_text(),
        'offset': round(head['x'] + head['width'] / 2 - ruler['x'], 1),
    }


def differences(got, screen, what):
    wrong = []
    if got['frame'] != '0':
        wrong.append(f'{what}: .pv-stage data-frame이 {got["frame"]!r}이고 \'0\'이어야 합니다')
    if got['clock'] != screen['zero']:
        wrong.append(f'{what}: 시간 표시가 {got["clock"]!r}이고 {screen["zero"]!r}이어야 합니다')
    if abs(got['offset']) > 0.5:
        wrong.append(f'{what}: 재생 헤드가 타임라인 0에서 {got["offset"]}px 떨어져 있습니다')
    return wrong


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--shots', type=Path)
    shots = parser.parse_args().shots
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    server = ServerProcess()
    google = None
    wrong = []
    try:
        google = ServerProcess('google', server)
        env = Env(server, google)
        targets = {name: late_start(env, name, screen['kind']) for name, screen in SCREENS.items()}
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            for width, height in WIDTHS.items():
                for name, screen in SCREENS.items():
                    context = browser.new_context(viewport={'width': width, 'height': height}, locale='ko-KR', reduced_motion='reduce')
                    page = context.new_page()
                    screen['open'](env, page, targets[name])
                    settle(page, screen)
                    if shots:
                        page.screenshot(path=str(shots / f'{name}-{width}.png'), full_page=True)
                    wrong += differences(read(page, screen), screen, f'{name} {width} 열기')
                    page.reload()
                    settle(page, screen)
                    wrong += differences(read(page, screen), screen, f'{name} {width} 새로고침')
                    context.close()
            browser.close()
    finally:
        if google:
            google.shutdown()
        server.shutdown()
        server.server_close()
    check(not wrong, f'첫 재생 위치가 0이 아닙니다({len(wrong)}건)\n' + '\n'.join(wrong))
    print('첫 재생 위치 0 확인: 편집기와 쇼츠, 폭 1440과 390, 열기와 새로고침')


if __name__ == '__main__':
    main()
