import io
import time
from urllib.parse import parse_qs, urlsplit

from PIL import Image

from probe_media import FPS, ffmpeg
from probe_support import check

RED = (255, 0, 0)
BLUE = (0, 0, 255)
MIXED = (128, 0, 128)
PLACED = {'motion': {'scale': 0.5, 'pos': [0.25, 0.25]}}
VARIANTS = {'motion': PLACED, 'opacity': {**PLACED, 'opacity': 0.5}, 'dissolve': {**PLACED, 'dissolve_in': 30}}


def solid(env, color):
    path = env.seed.fixtures / f'solid_{color}.webm'
    if not path.exists():
        ffmpeg('-f', 'lavfi', '-i', f'color=c={color}:size=320x180:rate={FPS}:duration=12', '-c:v', 'libvpx-vp9', '-b:v', '200k',
               '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', '-an', str(path))
    return path


def apply(env, target, ops, batch):
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': batch, 'ops': ops})


def sequence_of(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['sequence']


def layers_project(env, variant):
    if not hasattr(env, 'layer_projects'):
        env.layer_projects = {}
    if variant in env.layer_projects:
        return env.layer_projects[variant]
    target = env.dev.project(f'층 합성 {variant} {time.time_ns()}', 'longform', '재생 검증')
    media = [env.seed.media(target, f'{color}.mp4', 'no-scenes', proxy=solid(env, color)) for color in ('red', 'blue')]
    cut = lambda i, extra: {'op': 'cut.add', 'args': {'id': f'c{i}', 'media': media[i]['id'], 'src_in_t': {'num': 0, 'den': 1},
                            'src_out_t': {'num': 4, 'den': 1}, 'seq_in': 0, 'track': i + 1, **extra}}
    apply(env, target, [cut(0, {}), cut(1, VARIANTS[variant])], 'layers-seed')
    env.layer_projects[variant] = (target, media, sequence_of(env, target))
    return env.layer_projects[variant]


def open_editor(env, page, target):
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.pv-stage[data-frame]').wait_for()


def quadrants(page, sequence):
    stage = page.locator('.pv-stage').bounding_box()
    aspect = sequence['w'] / sequence['h']
    width = min(stage['width'], stage['height'] * aspect)
    height = width / aspect
    left, top = (stage['width'] - width) / 2, (stage['height'] - height) / 2
    shot = Image.open(io.BytesIO(page.locator('.pv-stage').screenshot())).convert('RGB')
    scale = shot.width / stage['width']
    at = lambda x, y: shot.getpixel((round((left + width * x) * scale), round((top + height * y) * scale)))
    return {'top-left': at(0.25, 0.25), 'bottom-right': at(0.75, 0.75)}


def expect_pixels(page, sequence, expected, label, timeout=12):
    deadline = time.time() + timeout
    while True:
        seen = quadrants(page, sequence)
        if all(max(abs(a - b) for a, b in zip(seen[key], color)) <= 40 for key, color in expected.items()):
            return
        check(time.time() < deadline, f'{label}: 화소 {seen}, 기대 {expected}')
        page.wait_for_timeout(100)


def seek(page, sequence, frame):
    fps = sequence['fps']['num'] / sequence['fps']['den']
    ruler = page.locator('.tl-ruler')
    box = ruler.bounding_box()
    page.mouse.click(box['x'] + frame * 56 / fps, box['y'] + box['height'] / 2)
    check(page.locator('.pv-stage').get_attribute('data-frame') == str(frame), f'{frame}프레임으로 가지 못했습니다: {page.locator(".pv-stage").get_attribute("data-frame")}')


def layers_motion(env, page, ctx):
    target, _, sequence = layers_project(env, 'motion')
    open_editor(env, page, target)
    expected = {'top-left': BLUE, 'bottom-right': RED}
    expect_pixels(page, sequence, expected, '정지 중 크기와 위치')
    page.screenshot(path=str(ctx['out'] / f'layers-motion-{ctx["width"]}.png'))
    page.get_by_role('button', name='재생').click()
    page.wait_for_function('''() => +document.querySelector('.pv-stage').dataset.frame > 40 &&
      [...document.querySelectorAll('.pv-stage video')].filter(v => !v.paused).length === 2''', timeout=10000)
    expect_pixels(page, sequence, expected, '재생 중 크기와 위치', timeout=2)


def layers_opacity(env, page, ctx):
    target, _, sequence = layers_project(env, 'opacity')
    open_editor(env, page, target)
    expect_pixels(page, sequence, {'top-left': MIXED, 'bottom-right': RED}, '불투명도 0.5')
    page.screenshot(path=str(ctx['out'] / f'layers-opacity-{ctx["width"]}.png'))


def layers_dissolve(env, page, ctx):
    target, _, sequence = layers_project(env, 'dissolve')
    open_editor(env, page, target)
    expect_pixels(page, sequence, {'top-left': RED, 'bottom-right': RED}, '디졸브 첫 프레임')
    seek(page, sequence, 15)
    expect_pixels(page, sequence, {'top-left': MIXED, 'bottom-right': RED}, '디졸브 가운데')
    page.screenshot(path=str(ctx['out'] / f'layers-dissolve-mid-{ctx["width"]}.png'))
    seek(page, sequence, 45)
    expect_pixels(page, sequence, {'top-left': BLUE, 'bottom-right': RED}, '디졸브 뒤')


def short_cuts_project(env):
    if hasattr(env, 'short_cuts_project'):
        return env.short_cuts_project
    target = env.dev.project(f'짧은 컷 이어 재생 {time.time_ns()}', 'longform', '재생 검증')
    media = [env.seed.media(target, f'짧은 컷 {i}.mp4', 'no-scenes') for i in range(3)]
    sequence = sequence_of(env, target)
    fps = sequence['fps']['num'] / sequence['fps']['den']
    ops, frame = [], 0
    for index, length in enumerate((0.5, 0.5, 0.5, 0.8, 1.0, 0.5, 0.7, 0.6)):
        if index == 4:
            frame += round(0.5 * fps)
        frames = round(length * fps)
        ops.append({'op': 'cut.add', 'args': {'id': f'c{index}', 'media': media[index % 3]['id'], 'src_in_t': {'num': index, 'den': 1},
                    'src_out_t': {'num': index * 10 + round(length * 10), 'den': 10}, 'seq_in': frame}})
        frame += frames
    apply(env, target, ops, 'short-cuts-seed')
    env.short_cuts_project = (target, media, frame, frame / fps)
    return env.short_cuts_project


def preload_short_cuts(env, page, ctx):
    target, media, end, seconds = short_cuts_project(env)
    urls = [env.dev.call('GET', f'/api/media/{item["id"]}')['views']['proxy_url'] for item in media]
    keys = {parse_qs(urlsplit(url).query)['key'][0] for url in urls}
    held = []

    def delay(route):
        if parse_qs(urlsplit(route.request.url).query).get('key', [None])[0] in keys:
            held.append((time.monotonic() + 0.8, route))
        else:
            route.continue_()

    def pump(script, timeout):
        deadline = time.monotonic() + timeout
        while True:
            due = [entry for entry in held if entry[0] <= time.monotonic()]
            for entry in due:
                held.remove(entry)
                entry[1].continue_()
            if page.evaluate(script):
                return
            check(time.monotonic() < deadline, f'{timeout}초 안에 조건이 차지 않았습니다: {script}')
            page.wait_for_timeout(20)

    for path in {urlsplit(url).path for url in urls}:
        page.route(f'**{path}**', delay)
    open_editor(env, page, target)
    pump('() => { const v = document.querySelector(".pv-video.on"); return Boolean(v && v.readyState >= 3 && !v.seeking); }', 20)
    page.get_by_role('button', name='재생').click()
    pump('() => +document.querySelector(".pv-stage").dataset.frame > 0', 10)
    advanced = page.evaluate('''() => { window.badges = 0; const stage = document.querySelector('.pv-stage');
      if (stage.querySelector('.pv-loading')) window.badges += 1;
      new MutationObserver(records => { for (const record of records) for (const node of record.addedNodes)
        if (node.nodeType === 1 && (node.matches('.pv-loading') || node.querySelector('.pv-loading'))) window.badges += 1;
      }).observe(stage, {childList: true, subtree: true});
      return +stage.dataset.frame; }''')
    started = time.monotonic()
    pump(f'() => +document.querySelector(".pv-stage").dataset.frame >= {end} && Boolean(document.querySelector("button[aria-label=\\"재생\\"]"))', seconds + 20)
    took = time.monotonic() - started
    badges = page.evaluate('() => window.badges')
    print(f'짧은 컷 8개: 길이 {seconds:.2f}초, 걸린 시간 {took:.2f}초(관찰 시작 프레임 {advanced}), 불러오는 중 {badges}회')
    check(badges == 0, f'재생 중 「불러오는 중」 배지가 {badges}번 나왔습니다')
    check(took <= seconds + 1.5, f'끝까지 {took:.2f}초가 걸렸습니다(길이 {seconds:.2f}초)')


PLACED_PIXELS = {'top-left': BLUE, 'bottom-right': RED}


def open_motion(env, page):
    target, media, sequence = layers_project(env, 'motion')
    open_editor(env, page, target)
    expect_pixels(page, sequence, PLACED_PIXELS, '층 합성 첫 화면')
    return media, sequence


def focused(locator):
    return locator.evaluate('el => el === document.activeElement')


def layers_focus_14(env, page, ctx):
    _, sequence = open_motion(env, page)
    button = page.locator('.preview-fullscreen')
    page.locator('.pv-stage').hover()
    button.click()
    page.wait_for_function('() => !!document.fullscreenElement')
    expect_pixels(page, sequence, PLACED_PIXELS, '전체 화면의 층 배치')
    check(focused(button), '전체 화면을 연 뒤 초점이 종료 단추에 없습니다')
    page.screenshot(path=str(ctx['out'] / 'layers-fullscreen-1440.png'))
    page.keyboard.press('Escape')
    page.wait_for_function('() => !document.fullscreenElement')
    check(focused(button), '전체 화면 종료 뒤 초점이 단추에 돌아오지 않습니다')
    expect_pixels(page, sequence, PLACED_PIXELS, '전체 화면 종료 뒤 층 배치')


def layers_tab_15(env, page, ctx):
    open_motion(env, page)
    page.get_by_role('button', name='재생').click()
    check(focused(page.get_by_role('button', name='멈춤')), '누른 뒤 재생 단추에 초점이 없습니다')
    page.keyboard.press('Tab')
    check(focused(page.get_by_role('button', name='다음 컷')), 'Tab이 다음 컷 단추로 가지 않습니다')
    page.keyboard.press('Shift+Tab')
    page.keyboard.press('Shift+Tab')
    check(focused(page.get_by_role('button', name='앞 컷')), 'Shift+Tab이 앞 컷 단추로 가지 않습니다')


def layers_narrow_16(env, page, ctx):
    _, sequence = open_motion(env, page)
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 가로 넘침이 있습니다')
    page.screenshot(path=str(ctx['out'] / 'layers-narrow-360.png'))


def layers_error_17(env, page, ctx):
    target, media, sequence = layers_project(env, 'motion')
    url = env.dev.call('GET', f'/api/media/{media[1]["id"]}')['views']['proxy_url']
    key = parse_qs(urlsplit(url).query)['key'][0]

    def fail(route):
        if parse_qs(urlsplit(route.request.url).query).get('key', [None])[0] == key:
            route.fulfill(status=403, body='expired')
        else:
            route.continue_()

    page.route(f'**{urlsplit(url).path}**', fail)
    open_editor(env, page, target)
    page.get_by_text('이 컷을 불러오지 못했어요').wait_for(timeout=15000)
    retry = page.get_by_role('button', name='다시 시도')
    check(retry.evaluate('''el => { const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); }'''), '다시 시도 단추가 층에 가립니다')
    page.screenshot(path=str(ctx['out'] / 'layers-error-1440.png'))
    page.unroute(f'**{urlsplit(url).path}**', fail)
    retry.click()
    expect_pixels(page, sequence, PLACED_PIXELS, '다시 시도 뒤 층 합성')
    check(focused(page.get_by_role('button', name='재생')), '다시 시도 뒤 재생 단추에 초점이 없습니다')


def layers_resize_18(env, page, ctx):
    _, sequence = open_motion(env, page)
    for width, height in ((360, 900), (834, 1194), (1440, 900)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(200)
        check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), f'{width} 폭에서 가로 넘침이 있습니다')
        expect_pixels(page, sequence, PLACED_PIXELS, f'{width} 폭으로 바꾼 뒤 층 배치')


FAILED_MEDIA = ({'rule': 'console-error', 'selector': 'console', 'why': '위 층 영상 주소의 403을 시험에서 의도적으로 반환'},)
OPERATIONS = [('layers-focus-14', layers_focus_14, 1440, ()), ('layers-tab-15', layers_tab_15, 1440, ()),
              ('layers-narrow-16', layers_narrow_16, 360, ()), ('layers-error-17', layers_error_17, 1440, FAILED_MEDIA),
              ('layers-resize-18', layers_resize_18, 1440, ())]
STATES = [('layers-motion', layers_motion), ('layers-opacity', layers_opacity), ('layers-dissolve', layers_dissolve),
          ('preload-short-cuts', preload_short_cuts)]
