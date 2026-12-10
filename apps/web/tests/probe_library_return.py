import re
import time

from probe_media import label_scenes
from probe_pick import NO_OVERFLOW_JS, radio, until
from probe_support import check, json_route

CATEGORY_URL = '**/api/categories/*/library'
WIDE = (1440, 640)
NARROW = (360, 800)
SOURCES = 10
NEW_LABEL = '복귀 뒤 고친 라벨'
SCREEN_JS = '''() => {
  const pressed = (el) => el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed');
  const side = document.querySelector('.lib-side');
  const scroller = document.querySelector('.lib-scroll');
  const selected = document.querySelector('.lib-scroll .scene-tile.on');
  return {
    state: {
      radios: [...document.querySelectorAll('.lib [role=radio][aria-checked=true]')].map((el) => el.textContent.replace(/\\d+$/, '')),
      direction: document.querySelector('.lib-sort .ibtn')?.getAttribute('aria-label') ?? null,
      search: document.querySelector('.lib-bar input[type=search]')?.value ?? null,
      boxes: [...side?.querySelectorAll('input[type=checkbox], [role=switch], [role=checkbox]') ?? []].map((el) => el.checked ?? pressed(el)),
      chips: [...side?.querySelectorAll('.chip.on') ?? []].map((el) => el.textContent),
      target: document.querySelector('.lib-pick .pick-target')?.textContent ?? null,
      selected: selected ? [selected.closest('.src-row')?.getAttribute('aria-label') ?? selected.querySelector('.tile-src')?.textContent, selected.querySelector('.dur').textContent] : null,
      rows: [...document.querySelectorAll('.lib-scroll .src-name')].map((el) => el.textContent),
      tiles: document.querySelectorAll('.lib-scroll .scene-tile').length,
      query: [new URLSearchParams(location.search).get('view'), new URLSearchParams(location.search).get('to')],
    },
    scroll: {list: Math.round(scroller?.scrollTop ?? 0), side: Math.round(side?.scrollTop ?? 0), window: Math.round(scrollY)},
  };
}'''


def seed(env):
    category = f'복귀 시험 {time.time_ns()}'
    target = env.dev.project('복귀 담을 곳', 'longform', category)
    store = env.dev.project('복귀 원본', 'longform', category)
    spare = env.dev.project('복귀 뺄 곳', 'longform', category)
    sources = []
    for index in range(SOURCES):
        item = env.seed.media(store, f'return_take_{index:02d}.mp4')
        label_scenes(env.dev, item)
        sources.append(item)
    env.seed.media(spare, 'return_take_spare.mp4')
    env.seed.media(store, 'return_take_busy.mp4', 'processing')
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [sources[0]['id']]})
    return {'scope': target['category_id'], 'target': target}


def search_box(page):
    return page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기')


def view_radio(page, name):
    return page.get_by_role('radiogroup', name='보기').get_by_role('radio', name=re.compile(f'^{name}'))


def open_filtered(env, page, data, size, view):
    page.set_viewport_size({'width': size[0], 'height': size[1]})
    page.goto(f'{env.dev.url}/library?scope={data["scope"]}')
    page.locator('.src-name').first.wait_for()
    page.evaluate('() => document.fonts.ready.then(() => true)')
    side = page.get_by_role('complementary', name='거르기')
    page.get_by_role('button', name=re.compile('^담을 프로젝트 ')).click()
    page.get_by_role('listbox', name='담을 프로젝트').get_by_role('option', name='복귀 담을 곳').click()
    side.get_by_text('안 담은 것만').click()
    side.get_by_text('복귀 뺄 곳').click()
    side.get_by_text('처리 중 소스도 보기').click()
    radio(page, '올린 날', '30일').click()
    radio(page, '씬 길이', '2~5초').click()
    side.get_by_role('button', name=re.compile('^액션')).click()
    search_box(page).fill('return')
    if view == 'scenes':
        view_radio(page, '씬 격자').click()
        radio(page, '정렬', '길이순').click()
        page.locator('.lib-bar .lib-sort .ibtn').click()
        page.locator('.scene-grid .scene-tile').first.wait_for()
    else:
        radio(page, '정렬', '이름순').click()
        page.locator('.lib-bar .lib-sort .ibtn').click()
    until(page, lambda: page.locator('.lib-scroll .scene-tile').count() == 18, f'거른 씬이 18개가 아닙니다: {page.locator(".lib-scroll .scene-tile").count()}')


def scroll_down(page, size):
    page.locator('.lib-side').evaluate('el => { el.scrollTop = 90; }')
    if size == WIDE:
        page.locator('.lib-scroll').evaluate('el => { el.scrollTop = 520; }')
    else:
        page.locator('.lib-scroll').evaluate('el => scrollTo(0, el.getBoundingClientRect().top + scrollY + 520)')
    page.wait_for_timeout(200)
    shown = page.evaluate(SCREEN_JS)['scroll']
    check(shown['list' if size == WIDE else 'window'] > 300, f'목록에 스크롤이 생기지 않았습니다: {shown}')


VISIBLE_JS = '''(selector) => [...document.querySelectorAll(selector)].findIndex((el) => {
  const r = el.getBoundingClientRect(); const box = document.querySelector('.lib-scroll').getBoundingClientRect();
  return r.top >= Math.max(0, box.top) + 8 && r.bottom <= Math.min(innerHeight, box.bottom) - 8;
})'''


def visible(page, selector):
    index = page.evaluate(VISIBLE_JS, selector)
    check(index >= 0, f'창 안에 보이는 {selector}가 없습니다')
    return page.locator(selector).nth(index)


def check_play_bar(page):
    detail = page.get_by_role('complementary', name='씬')
    play = detail.get_by_role('button', name='재생', exact=True)
    play.wait_for(timeout=5000)
    box, view = play.bounding_box(), page.viewport_size
    check(box and box['x'] >= 0 and box['y'] >= 0 and box['x'] + box['width'] <= view['width'] and box['y'] + box['height'] <= view['height'],
          f'1440×640에서 씬 상세 재생 단추가 화면 밖입니다: {box}')
    play.click()
    stop = detail.get_by_role('button', name='멈춤', exact=True)
    stop.wait_for(timeout=5000)
    stop.click()


def pick_scene(page):
    tile = visible(page, '.lib-scroll .scene-tile .thumb')
    tile.click()
    tile.locator('.scrub-time').wait_for()
    page.mouse.move(0, 0)
    page.wait_for_timeout(200)
    if page.viewport_size == {'width': WIDE[0], 'height': WIDE[1]}:
        check_play_bar(page)


def relabel(page):
    row = page.locator('.slist .srow').first
    row.get_by_role('button', name='씬 1 라벨 고치기').click()
    box = page.get_by_role('textbox', name='씬 라벨')
    box.fill(f'{NEW_LABEL} {time.time_ns() % 100000}')
    value = box.input_value()
    box.press('Enter')
    row.get_by_text(value).wait_for()
    return value


def settled(page):
    page.wait_for_timeout(200)
    return page.evaluate(SCREEN_JS)


def leave(page, link):
    link.evaluate('el => el.scrollIntoView({block: "nearest"})')
    before = settled(page)
    link.click()
    page.wait_for_url(re.compile('/m/'))
    page.locator('.slist .srow').first.wait_for()
    return before


def come_back(page, data, ctx, before, how, name, loaded):
    label = relabel(page)
    earlier = set(loaded)
    held = []
    requests = []
    watch = lambda request: requests.append(request.url)
    page.on('request', watch)
    page.route(CATEGORY_URL, lambda route: held.append(route))
    projects = f'**/api/projects/{data["target"]["id"]}/library'
    page.route(projects, lambda route: held.append(route))
    if how == 'back':
        page.go_back()
    else:
        page.get_by_role('link', name='소스 목록').click()
    until(page, lambda: held, '복귀 뒤 대분류 자료를 다시 요청하지 않습니다')
    page.wait_for_timeout(500)
    waiting = page.evaluate(SCREEN_JS)
    page.screenshot(path=str(ctx['out'] / f'{name}-waiting-{ctx["width"]}.png'))
    problems = []

    def compare(shown, when):
        for key, value in before['state'].items():
            if shown['state'][key] != value:
                problems.append(f'{when} {key}: {value} -> {shown["state"][key]}')
        for key, value in before['scroll'].items():
            if abs(shown['scroll'][key] - value) > 2:
                problems.append(f'{when} 스크롤 {key}: {value} -> {shown["scroll"][key]}')

    compare(waiting, '응답 전')
    if page.locator('.lib .skeleton').count():
        problems.append('응답 전에 뼈대가 보입니다')
    if page.locator('.lib-pick .spin, .src-pick .spin').count():
        problems.append('응답 전에 담기 상태가 도는 표시입니다')
    if page.get_by_text(label).count():
        problems.append('응답을 잡아 둔 사이에 고친 라벨이 보입니다')
    for route in held:
        route.continue_()
    page.unroute(CATEGORY_URL)
    page.unroute(projects)
    try:
        page.locator('.lib-scroll .tile-label', has_text=label).first.wait_for(state='attached', timeout=8000)
    except Exception:
        problems.append('고친 라벨이 목록에 반영되지 않습니다')
    compare(settled(page), '응답 뒤')
    if page.locator('.lib-scroll .scene-tile.on').count() == 1:
        tile = page.locator('.lib-scroll .scene-tile.on .thumb')
        box = tile.bounding_box()
        if box and 0 <= box['y'] and box['y'] + box['height'] <= page.viewport_size['height']:
            tile.hover()
            tile.locator('.scrub-time').wait_for()
            page.mouse.move(0, 0)
    strips = [url for url in requests if url in earlier]
    if strips:
        problems.append(f'받았던 썸네일 띠를 다시 요청합니다: {len(strips)}번')
    page.remove_listener('request', watch)
    if not page.evaluate(NO_OVERFLOW_JS):
        problems.append('가로 넘침이 있습니다')
    check(not problems, f'{name}: ' + ' / '.join(problems))


def prepare(env, page, ctx, view):
    data = seed(env)
    loaded = set()
    page.on('requestfinished', lambda request: request.url.endswith('/thumbs') and loaded.add(request.url))
    size = WIDE if ctx['width'] >= 1440 else NARROW
    open_filtered(env, page, data, size, view)
    scroll_down(page, size)
    pick_scene(page)
    check(loaded, '떠나기 전에 받은 썸네일 띠가 없습니다')
    return data, size, loaded


def source_list(env, page, ctx):
    data, _, loaded = prepare(env, page, ctx, 'sources')
    before = leave(page, visible(page, '.lib-scroll .src-name'))
    come_back(page, data, ctx, before, 'list', 'return-sources', loaded)


def original_back(env, page, ctx):
    data, _, loaded = prepare(env, page, ctx, 'sources')
    before = leave(page, page.get_by_role('link', name='원본에서 보기'))
    come_back(page, data, ctx, before, 'back', 'return-original', loaded)


def scene_grid(env, page, ctx):
    data, size, loaded = prepare(env, page, ctx, 'scenes')
    for how in ['list', 'back']:
        if size == NARROW:
            scroll_down(page, size)
        before = leave(page, page.get_by_role('link', name='원본에서 보기'))
        come_back(page, data, ctx, before, how, f'return-grid-{how}', loaded)


def refetch_failed(env, page, ctx):
    prepare(env, page, ctx, 'sources')
    before = leave(page, visible(page, '.lib-scroll .src-name'))
    page.route(CATEGORY_URL, json_route(500, {}))
    page.go_back()
    page.wait_for_timeout(800)
    shown = page.evaluate(SCREEN_JS)
    check(shown['state'] == before['state'], f'다시 받기에 실패하자 보던 화면이 바뀝니다: {before["state"]} -> {shown["state"]}')
    check(page.get_by_role('button', name='다시 시도').count() == 0 and page.locator('.lib .skeleton').count() == 0,
          '다시 받기에 실패하자 보던 화면 대신 오류나 뼈대가 보입니다')


def resized(env, page, ctx):
    prepare(env, page, ctx, 'sources')
    before = leave(page, visible(page, '.lib-scroll .src-name'))
    page.get_by_role('link', name='소스 목록').click()
    page.locator('.lib-scroll .src-name').first.wait_for()
    for size in [NARROW, WIDE]:
        page.set_viewport_size({'width': size[0], 'height': size[1]})
        page.wait_for_timeout(300)
        shown = page.evaluate(SCREEN_JS)
        check(shown['state'] == before['state'], f'{size[0]}: 폭을 바꾸자 되살린 상태가 달라집니다: {before["state"]} -> {shown["state"]}')
        check(page.evaluate(NO_OVERFLOW_JS), f'{size[0]}: 가로 넘침이 있습니다')


STATES = [
    ('library-return-sources', source_list, [1440, 360], ()), ('library-return-original', original_back, [1440, 360], ()),
    ('library-return-grid', scene_grid, [1440, 360], ()), ('library-return-error', refetch_failed, [1440], ('failed',)),
    ('library-return-resize', resized, [1440], ()),
]
