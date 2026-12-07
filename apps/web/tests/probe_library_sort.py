import json
import re
import time

from probe_pick import NO_OVERFLOW_JS, focused, radio, row_names, until
from probe_support import LONG_FILE, check, check_chips, check_inside_window, check_radio_keys, json_route

SOURCES = [('나비.mp4', 20), ('가을.mp4', 12), ('다리.mp4', 15)]
LABELS = {('나비.mp4', 0): '하늘 베기', ('다리.mp4', 2): '강 건너기'}
TIMES = ['0:00.0~0:02.0', '0:02.0~0:03.8', '0:03.8~0:06.4', '0:06.4~0:08.8', '0:08.8~0:12.0']
WIDTHS = [(1440, 900), (1100, 800), (1025, 800), (390, 844), (360, 800)]
FLIP = re.compile('^(내림|오름)차순, ')
FLIP_NAMES = {'desc': '내림차순, 오름차순으로 바꾸기', 'asc': '오름차순, 내림차순으로 바꾸기'}
CATEGORY_URL = '**/api/categories/*/library'
TILES_JS = '''() => [...document.querySelectorAll('.scene-grid .scene-tile')].map((tile) => [
  tile.querySelector('.tile-src > .ell:last-child').textContent, tile.querySelector('.tile-label').textContent, tile.querySelector('.dur').textContent])'''
BAR_JS = '''() => {
  const bar = document.querySelector('.lib-bar');
  const box = (el) => { const r = el.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom}; };
  const parts = [bar.querySelector('.search'), bar.querySelector('[role=radiogroup][aria-label="보기"]'), bar.querySelector('.lib-sort'), bar.querySelector('.lib-actions'), bar.querySelector('.lib-pick')].filter(Boolean);
  return {bar: box(bar), parts: parts.map(box), overflow: bar.scrollWidth - bar.clientWidth};
}'''


def seed(env, names=SOURCES, labels=LABELS):
    category = f'정렬 시험 {time.time_ns()}'
    project = env.dev.project('정렬 원본', 'longform', category)
    for name, seconds in names:
        item = env.seed.media(project, name, seconds=seconds)
        scenes = env.dev.call('GET', f'/api/media/{item["id"]}/scenes')
        ops = [{'op': 'scene.label', 'target_id': scenes[at]['id'], 'expected_rev': scenes[at]['rev'], 'args': {'label': label, 'tags': []}}
               for (owner, at), label in labels.items() if owner == name]
        if ops:
            version = env.dev.call('GET', f'/api/projects/{project["id"]}/doc')['version']
            env.dev.call('POST', f'/api/projects/{project["id"]}/batch', {'base_version': version, 'batch_id': f'sort-{item["id"]}', 'ops': ops})
        time.sleep(0.02)
    return project['category_id']


def open_sort(env, page, scope, view=None, size=(1440, 900)):
    page.set_viewport_size({'width': size[0], 'height': size[1]})
    page.goto(f'{env.dev.url}/library?scope={scope}' + (f'&view={view}' if view else ''))
    page.locator('.src-name, .scene-grid .scene-tile').first.wait_for()
    page.evaluate('() => document.fonts.ready.then(() => true)')


def sort_group(page):
    return page.locator('.lib-bar').get_by_role('radiogroup', name='정렬')


def flip(page):
    return page.locator('.lib-bar').get_by_role('button', name=FLIP)


def sort_radio(page, name):
    return radio(page, '정렬', name)


def view_radio(page, name):
    return page.get_by_role('radiogroup', name='보기').get_by_role('radio', name=re.compile(f'^{name}'))


def check_choice(page, name, direction, what):
    check(sort_radio(page, name).get_attribute('aria-checked') == 'true', f'{what}: 「{name}」이 골라져 있지 않습니다')
    check(flip(page).get_attribute('aria-label') == FLIP_NAMES[direction], f'{what}: 방향 단추 이름이 다릅니다: {flip(page).get_attribute("aria-label")}')
    check(flip(page).get_attribute('title') == FLIP_NAMES[direction], f'{what}: 방향 단추 title이 다릅니다')


def tile(name, at):
    return (name, LABELS.get((name, at), TIMES[at]))


def groups(*names):
    return [tile(name, at) for name in names for at in range(5)]


ROWS = {
    ('최신순', 'desc'): ['다리.mp4', '가을.mp4', '나비.mp4'], ('최신순', 'asc'): ['나비.mp4', '가을.mp4', '다리.mp4'],
    ('이름순', 'asc'): ['가을.mp4', '나비.mp4', '다리.mp4'], ('이름순', 'desc'): ['다리.mp4', '나비.mp4', '가을.mp4'],
    ('길이순', 'desc'): ['나비.mp4', '다리.mp4', '가을.mp4'], ('길이순', 'asc'): ['가을.mp4', '다리.mp4', '나비.mp4'],
}
UNLABELED_DARI = [tile('다리.mp4', at) for at in (0, 1, 3, 4)]
NAMED = [*groups('가을.mp4'), tile('다리.mp4', 2), *[tile('나비.mp4', at) for at in range(1, 5)], *UNLABELED_DARI, tile('나비.mp4', 0)]
TILES = {
    ('최신순', 'desc'): groups('다리.mp4', '가을.mp4', '나비.mp4'), ('최신순', 'asc'): groups('나비.mp4', '가을.mp4', '다리.mp4'),
    ('이름순', 'asc'): NAMED,
    ('이름순', 'desc'): [tile('나비.mp4', 0), *UNLABELED_DARI, *[tile('나비.mp4', at) for at in range(1, 5)], tile('다리.mp4', 2), *groups('가을.mp4')],
}
LENGTHS = ['3.2초', '2.6초', '2.4초', '2.0초', '1.8초']


def check_order(page, view, name, direction):
    what = f'{view} {name} {direction}'
    check_choice(page, name, direction, what)
    if view == '소스별':
        until(page, lambda: row_names(page) == ROWS[(name, direction)], f'{what}: 줄 순서가 다릅니다: {row_names(page)}')
        return
    if name == '길이순':
        expected = [length for length in (LENGTHS if direction == 'desc' else LENGTHS[::-1]) for _ in range(3)]
        until(page, lambda: [t[2] for t in page.evaluate(TILES_JS)] == expected, f'{what}: 길이 순서가 다릅니다: {[t[2] for t in page.evaluate(TILES_JS)]}')
        return
    shown = lambda: [(t[0], t[1]) for t in page.evaluate(TILES_JS)]
    until(page, lambda: shown() == TILES[(name, direction)], f'{what}: 씬 순서가 다릅니다: {shown()}')


def order(env, page, ctx):
    scope = seed(env)
    open_sort(env, page, scope)
    check(sort_group(page).count() == 1, '상단 막대에 「정렬」이 없습니다')
    check(page.get_by_role('radiogroup', name='정렬').count() == 1, '「정렬」이 하나가 아닙니다')
    check(page.get_by_role('complementary', name='거르기').get_by_role('radiogroup', name='정렬').count() == 0, '거르기 칸에 「정렬」이 남아 있습니다')
    check(sort_group(page).get_by_role('radio').all_inner_texts() == ['최신순', '이름순', '길이순'], '정렬 칸이 최신순, 이름순, 길이순이 아닙니다')
    check_inside_window(page, sort_group(page), '1440 첫 화면의 정렬')
    for view in ['소스별', '씬 격자']:
        view_radio(page, view).click()
        check(sort_group(page).count() == 1, f'{view}: 「정렬」이 없습니다')
        check_order(page, view, '최신순', 'desc')
        flip(page).click()
        check_order(page, view, '최신순', 'asc')
        sort_radio(page, '이름순').click()
        check_order(page, view, '이름순', 'asc')
        sort_radio(page, '이름순').click()
        check_order(page, view, '이름순', 'desc')
        sort_radio(page, '길이순').click()
        check_order(page, view, '길이순', 'desc')
        flip(page).click()
        check_order(page, view, '길이순', 'asc')
        sort_radio(page, '최신순').click()
        check_order(page, view, '최신순', 'desc')
    sort_radio(page, '길이순').click()
    flip(page).click()
    view_radio(page, '소스별').click()
    check_order(page, '소스별', '길이순', 'asc')
    page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기').fill('mp4')
    check_order(page, '소스별', '길이순', 'asc')
    view_radio(page, '씬 격자').click()
    page.wait_for_timeout(800)
    check_order(page, '씬 격자', '길이순', 'asc')


def keys(env, page, ctx):
    scope = seed(env)
    open_sort(env, page, scope)
    page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기').focus()
    page.keyboard.press('Tab')
    check(focused(view_radio(page, '소스별')), '찾기 다음 Tab이 보기가 아닙니다')
    page.keyboard.press('Tab')
    check(focused(sort_radio(page, '최신순')), '보기 다음 Tab이 정렬이 아닙니다')
    page.keyboard.press('Tab')
    check(focused(flip(page)), '정렬 다음 Tab이 방향 단추가 아닙니다')
    page.keyboard.press('Enter')
    check_order(page, '소스별', '최신순', 'asc')
    check(focused(flip(page)), '방향을 뒤집은 뒤 초점이 방향 단추에 없습니다')
    page.keyboard.press('Space')
    check_order(page, '소스별', '최신순', 'desc')
    page.keyboard.press('Shift+Tab')
    check(focused(sort_radio(page, '최신순')), '방향 단추에서 Shift+Tab이 고른 정렬로 가지 않습니다')
    for key, name, direction in [('ArrowRight', '이름순', 'asc'), ('ArrowRight', '길이순', 'desc'), ('ArrowRight', '최신순', 'desc'), ('ArrowLeft', '길이순', 'desc')]:
        page.keyboard.press(key)
        check_order(page, '소스별', name, direction)
        check(focused(sort_radio(page, name)), f'{key} 뒤 초점이 「{name}」에 없습니다')
    page.keyboard.press('Space')
    check_order(page, '소스별', '길이순', 'asc')
    check(focused(sort_radio(page, '길이순')), '같은 칸을 다시 누른 뒤 초점이 사라집니다')
    check_radio_keys(page, sort_group(page), '정렬')


def check_bar(page, what):
    check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 문서 가로 스크롤이 생깁니다')
    info = page.evaluate(BAR_JS)
    check(info['overflow'] <= 0, f'{what}: 막대가 {info["overflow"]}px 넘칩니다')
    for part in info['parts']:
        check(part['w'] > 0 and part['x'] >= info['bar']['x'] - 0.5 and part['right'] <= info['bar']['right'] + 0.5, f'{what}: 막대 밖으로 나간 것이 있습니다: {part}')
    for at, a in enumerate(info['parts']):
        for b in info['parts'][at + 1:]:
            check(not (a['x'] < b['right'] - 0.5 and b['x'] < a['right'] - 0.5 and a['y'] < b['bottom'] - 0.5 and b['y'] < a['bottom'] - 0.5), f'{what}: 막대 안에서 겹칩니다: {a} / {b}')
    check_chips(sort_group(page), f'{what} 정렬', one_line=True)
    group, button = sort_group(page).bounding_box(), flip(page).bounding_box()
    check(abs(group['y'] + group['height'] / 2 - button['y'] - button['height'] / 2) <= 1, f'{what}: 방향 단추가 정렬 칸과 다른 줄이거나 가운데가 어긋납니다: {group} {button}')
    check(0 <= button['x'] - group['x'] - group['width'] <= 8, f'{what}: 방향 단추가 정렬 칸 바로 옆이 아닙니다: {group} {button}')
    check(button['width'] == button['height'] == 32, f'{what}: 방향 단추가 32px 아이콘 단추가 아닙니다: {button}')


def inflate(route):
    response = route.fetch()
    body = response.json()
    media = [{**item, 'id': f'{item["id"]}-{n}'} for n in range(67) for item in body['media']]
    scenes = [{**item, 'id': f'{item["id"]}-{n}', 'media': f'{item["media"]}-{n}'} for n in range(67) for item in body['scenes']]
    route.fulfill(response=response, body=json.dumps({**body, 'media': media, 'scenes': scenes}))


def bar_at_load(env, page, scope, size, many):
    held = []
    page.route(CATEGORY_URL, lambda route: held.append(route))
    page.set_viewport_size({'width': size[0], 'height': size[1]})
    page.goto(f'{env.dev.url}/library?scope={scope}')
    sort_group(page).wait_for()
    page.evaluate('() => document.fonts.ready.then(() => true)')
    page.wait_for_timeout(200)
    look = lambda: {'막대 높이': page.locator('.lib-bar').bounding_box()['height'], '보기 폭': page.get_by_role('radiogroup', name='보기').bounding_box()['width'],
                    '정렬 x': sort_group(page).bounding_box()['x'], '막대 안 정렬 y': sort_group(page).bounding_box()['y'] - page.locator('.lib-bar').bounding_box()['y']}
    before = look()
    until(page, lambda: held, '대분류 자료 요청이 없습니다')
    for route in held:
        inflate(route) if many else route.continue_()
    page.locator('.src-name').first.wait_for()
    page.wait_for_timeout(200)
    after = look()
    page.unroute(CATEGORY_URL)
    return before, after


def narrow(env, page, ctx):
    scope = seed(env, [(LONG_FILE, 12), ('가을.mp4', 12)], {})
    for size in WIDTHS:
        open_sort(env, page, scope, size=size)
        check_bar(page, f'{size[0]}')
        view_radio(page, '씬 격자').click()
        check_bar(page, f'{size[0]} 씬 격자')
        for many in [False, True]:
            before, after = bar_at_load(env, page, scope, size, many)
            check(before == after, f'{size[0]}{" 큰 수" if many else ""}: 받는 동안과 받은 뒤 막대가 움직입니다: {before} -> {after}')
            check_bar(page, f'{size[0]}{" 큰 수" if many else ""} 받은 뒤')


def resize(env, page, ctx):
    scope = seed(env)
    open_sort(env, page, scope)
    sort_radio(page, '길이순').click()
    flip(page).click()
    search = page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기')
    search.fill('mp4')
    for size in [(360, 800), (1440, 900)]:
        page.set_viewport_size({'width': size[0], 'height': size[1]})
        page.wait_for_timeout(200)
        check_bar(page, f'창 {size[0]}')
        check_order(page, '소스별', '길이순', 'asc')
        check(search.input_value() == 'mp4', f'창 {size[0]}: 찾기 글이 사라집니다')


def states(env, page, ctx):
    scope = seed(env)
    page.route(CATEGORY_URL, json_route(500, {}))
    page.goto(f'{env.dev.url}/library?scope={scope}')
    page.get_by_role('button', name='다시 시도').wait_for()
    check(sort_group(page).count() == 1, '자료를 못 받으면 「정렬」이 사라집니다')
    sort_radio(page, '이름순').click()
    page.screenshot(path=str(ctx['out'] / 'sort-error-1440.png'))
    page.unroute(CATEGORY_URL)
    page.get_by_role('button', name='다시 시도').click()
    page.locator('.src-name').first.wait_for()
    check_order(page, '소스별', '이름순', 'asc')
    page.route('**/api/me', json_route(200, {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}))
    open_sort(env, page, scope)
    check_order(page, '소스별', '최신순', 'desc')
    sort_radio(page, '길이순').click()
    check_order(page, '소스별', '길이순', 'desc')
    view_radio(page, '씬 격자').click()
    flip(page).click()
    check_order(page, '씬 격자', '길이순', 'asc')
    page.screenshot(path=str(ctx['out'] / 'sort-worker-1440.png'))


def shots(env, page, ctx):
    scope = seed(env)

    def save(name):
        page.wait_for_timeout(500)
        page.screenshot(path=str(ctx['out'] / f'sort-{name}.png'))

    def to_bar():
        if page.viewport_size['width'] <= 1024:
            page.locator('.lib-bar').evaluate('el => el.scrollIntoView({block: "start"})')

    for size in WIDTHS:
        for view, slug in [(None, 'sources'), ('scenes', 'scenes')]:
            open_sort(env, page, scope, view, size)
            to_bar()
            save(f'{slug}-{size[0]}')
        page.evaluate('() => window.scrollTo(0, 0)')
        save(f'first-screen-{size[0]}')
        held = []
        page.route(CATEGORY_URL, lambda route: held.append(route))
        page.goto(f'{env.dev.url}/library?scope={scope}')
        sort_group(page).wait_for()
        to_bar()
        save(f'loading-{size[0]}')
        for route in held:
            inflate(route)
        page.locator('.src-name').first.wait_for()
        to_bar()
        save(f'many-{size[0]}')
        page.unroute(CATEGORY_URL)
    for size in [(1440, 900), (360, 800)]:
        open_sort(env, page, scope, size=size)
        sort_radio(page, '길이순').click()
        to_bar()
        flip(page).focus()
        page.keyboard.press('Enter')
        save(f'flip-focus-{size[0]}')
        flip(page).evaluate('el => el.blur()')
        flip(page).hover()
        save(f'flip-hover-{size[0]}')


STATES = [
    ('library-sort-order', order, ()), ('library-sort-keys', keys, ()), ('library-sort-narrow', narrow, ()),
    ('library-sort-resize', resize, ()), ('library-sort-states', states, ('failed',)), ('library-sort-shots', shots, ()),
]
