import re
from urllib.parse import urlsplit

from probe_support import check


def requested(page):
    paths = []
    page.on('request', lambda request: paths.append(urlsplit(request.url).path) if request.method == 'GET' else None)
    return lambda pattern: [path for path in paths if re.fullmatch(pattern, path)]


def point(page, tile, ratio):
    tile.evaluate('el => el.scrollIntoView({block: "nearest", inline: "nearest"})')
    box = tile.bounding_box()
    page.mouse.move(box['x'] + 4 + (box['width'] - 8) * ratio, box['y'] + box['height'] / 2)


def check_lazy(page, selector):
    attributes = page.locator(selector).evaluate_all('els => els.map(el => [el.getAttribute("loading"), el.getAttribute("decoding")])')
    check(attributes and all(pair == ['lazy', 'async'] for pair in attributes), f'씬 그림이 늦게 불러오기가 아닙니다: {attributes}')


def entry(env, page, ctx):
    lib = env.library()
    address = f'{env.dev.url}/library?scope={lib["category"]}'
    seen = requested(page)
    held = []
    page.route('**/api/media/*/thumbs', lambda route: held.append(route))
    page.goto(address)
    ready = page.get_by_role('region', name='boss_rush_take03.mp4')
    ready.locator('.scene-tile .thumb img').first.wait_for()
    page.locator('.src-row', has_text='field_night_run_05.mp4').get_by_text(re.compile(r'\d+%')).wait_for()
    page.wait_for_timeout(500)
    counts = {'mediaDetail': len(seen(r'/api/media/[^/]+')), 'doc': len(seen(r'/api/projects/[^/]+/doc')),
              'mediaJobs': len(seen(r'/api/media/[^/]+/jobs')), 'library': len(seen(r'/api/categories/[^/]+/library')),
              'thumbs': len(seen(r'/api/media/[^/]+/thumbs'))}
    check(counts == {'mediaDetail': 0, 'doc': 0, 'mediaJobs': 0, 'library': 1, 'thumbs': 0}, f'라이브러리 진입 요청 수가 다릅니다: {counts}')
    check_lazy(page, '.src-strip .scene-tile .thumb img')
    tile = ready.locator('.scene-tile .thumb').nth(1)
    still = tile.locator('img').get_attribute('src')
    point(page, tile, 0)
    point(page, tile, 1)
    page.wait_for_timeout(100)
    check(len(held) == 1 and tile.locator('.scrub-time').count() == 0 and tile.locator('img').get_attribute('src') == still, '썸네일 띠를 받기 전에는 씬 그림 그대로여야 합니다')
    held[0].continue_()
    tile.locator('.scrub-time').wait_for()
    last = tile.locator('img').get_attribute('src')
    check(last != still, '썸네일 띠가 도착해도 지금 포인터 자리의 그림이 아닙니다')
    point(page, tile, 0)
    page.wait_for_timeout(100)
    check(tile.locator('img').get_attribute('src') != last, '썸네일 띠 스크럽이 그림을 바꾸지 않습니다')
    check_lazy(page, '.src-strip .scene-tile .thumb img')
    page.mouse.move(0, 0)
    point(page, ready.locator('.scene-tile .thumb').nth(2), 0.5)
    ready.locator('.scene-tile .thumb').nth(2).locator('.scrub-time').wait_for()
    strip = f'/api/media/{lib["ready"]["id"]}/thumbs'
    check(seen(r'/api/media/[^/]+/thumbs') == [strip], f'한 소스의 썸네일 띠를 한 번만 받지 않습니다: {seen(r"/api/media/[^/]+/thumbs")}')
    page.unroute('**/api/media/*/thumbs')
    for view, holder in [('scenes', '.scene-grid'), (None, '.near')]:
        page.goto(f'{address}&view={view}' if view else address)
        if view is None:
            ready.locator('.scene-tile .thumb').nth(1).click()
        hovered = page.locator(f'{holder} .scene-tile .thumb').nth(1)
        point(page, hovered, 0.5)
        hovered.locator('.scrub-line' if holder == '.near' else '.scrub-time').wait_for()
        check_lazy(page, f'{holder} .scene-tile .thumb img')
