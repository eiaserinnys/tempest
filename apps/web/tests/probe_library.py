import re
import time

from probe_library_entry import entry
from probe_media import LONG_PROBE
from probe_support import (LINES_JS, LONG_FILE, ServerProcess, category_button, category_option, check, check_inside_window,
                           json_route, pick_category)

NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
SCOPE_KEY = 'tempest:library:scope'
SCOPE_NAMES = ['파도', '가람', '하늘', '나래', '타래', '다솜', '카누', '라온', '차돌', '마루', '자작', '바다']
SCOPE_PROJECTS = {'하늘': 3, '나래': 1, '타래': 2}
LONG_CATEGORY = '시즌 오프닝 트레일러와 시즌 업데이트 홍보 영상을 한데 모아 두는 아주 긴 이름의 대분류'
OPEN_LIST = '.picker-list'


class Env:
    def __init__(self, dev, google, seed, servers):
        self.dev = dev
        self.google = google
        self.seed = seed
        self.servers = servers
        self.lib = None
        self.scoped = None

    def scope_server(self):
        if self.scoped is None:
            server = ServerProcess()
            self.servers.append(server)
            ids = {}
            for name in SCOPE_NAMES:
                ids[name] = server.call('POST', '/api/categories', {'name': name})['id']
                for index in range(SCOPE_PROJECTS.get(name, 0)):
                    server.call('POST', '/api/projects', {'category_id': ids[name], 'kind': 'longform', 'title': f'{name} 프로젝트 {index + 1}'})
            self.scoped = (server, ids)
        return self.scoped

    def library(self):
        if self.lib is None:
            self.lib = self.seed.library('라이브러리 시험')
            self.lib['category'] = self.lib['main']['category_id']
        return self.lib

    def fresh_source(self, name):
        if not hasattr(self, 'spare'):
            self.spare = self.dev.project('원본 시험', 'longform', '원본 시험')
        media = self.seed.media(self.spare, f'{name}_{time.time_ns()}.mp4')
        from probe_media import label_scenes
        return media, label_scenes(self.dev, media)


def open_library(env, page, view=None):
    lib = env.library()
    page.goto(f'{env.dev.url}/library?scope={lib["category"]}' + (f'&view={view}' if view else ''))
    page.locator('.src-row, .scene-tile').first.wait_for()
    page.evaluate('() => document.fonts.ready.then(() => true)')
    return lib


def sources(env, page, ctx):
    open_library(env, page)
    page.locator('.src-row').nth(3).wait_for()
    view = page.get_by_role('radiogroup', name='보기')
    check(view.get_by_role('radio', name='소스별').locator('.n').inner_text() == '4', '소스별 수가 처리 중과 실패한 소스를 포함한 4가 아닙니다')
    busy = page.get_by_role('region', name='field_night_run_05.mp4')
    check(busy.get_by_text('처리 중').count() == 1 and busy.locator('.skeleton').count() > 0, '처리 중 소스에 표시와 뼈대가 없습니다')
    check(busy.get_by_text('저해상도본 만드는 중 40%').count() == 1, '처리 중 소스에 진행률이 없습니다')
    check(page.get_by_role('region', name='broken_upload_take01.mp4').get_by_text('처리 실패').count() == 1, '실패한 소스에 표시가 없습니다')
    whole = page.get_by_role('region', name='town_walk_A_01.mp4')
    check(whole.locator('.scene-tile').count() == 1 and whole.get_by_text('씬 1', exact=True).count() == 1 and whole.get_by_text('씬이 없어요').count() == 0,
          '컷이 없는 소스가 통 씬 하나로 보이지 않습니다')
    ready = page.get_by_role('region', name='boss_rush_take03.mp4')
    head = ready.locator('.src-head .meta').inner_text()
    check('1920×1080' in head and '29.97 fps' in head, f'소스 목록 행에 원본 해상도와 fps가 없습니다: {head}')
    tile = ready.locator('.scene-tile .thumb').nth(1)
    tile.evaluate('el => el.scrollIntoView({block: "nearest", inline: "nearest"})')
    box = tile.bounding_box()
    page.mouse.move(box['x'] + 4, box['y'] + box['height'] / 2)
    tile.locator('.scrub-time').wait_for()
    first = tile.locator('img').get_attribute('src')
    page.mouse.move(box['x'] + box['width'] - 4, box['y'] + box['height'] / 2)
    page.wait_for_timeout(100)
    check(tile.locator('.scrub-time').count() == 1 and tile.locator('img').get_attribute('src') != first, '썸네일 띠 스크럽이 그림을 바꾸지 않습니다')
    page.mouse.move(0, 0)
    ready.locator('.scene-tile .thumb').first.click()
    detail = page.get_by_role('complementary', name='씬')
    detail.get_by_role('heading', name='보스 등장').wait_for()
    source_cell = detail.locator('dl.facts dd').first
    source = source_cell.inner_text()
    check('1920×1080' in source and '29.97 fps' in source, f'씬 상세 소스 줄에 원본 해상도와 fps가 없습니다: {source}')
    check(source_cell.locator(':scope > .ell').inner_text() == 'boss_rush_take03.mp4' and source_cell.locator(':scope > .meta').inner_text().endswith('29.97 fps'),
          f'씬 상세 소스 칸이 파일 이름 줄과 해상도·fps 줄로 나뉘지 않았습니다: {source}')
    centers = page.evaluate('''() => { const dd = document.querySelector('.lib-detail dl.facts dd'); const dt = dd.previousElementSibling;
      const mid = (el) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; }; return [mid(dt), mid(dd.firstElementChild)]; }''')
    check(abs(centers[0] - centers[1]) <= 2, f'「소스」 이름표가 첫 줄과 세로 가운데가 아닙니다: {centers}')
    check(detail.locator('video').get_attribute('src') is not None, '고른 씬의 클립이 재생기에 없습니다')
    detail.get_by_role('button', name='재생').click()
    page.wait_for_function('() => { const v = document.querySelector(".lib-detail video"); return v && v.currentTime > 0.2; }', timeout=5000)
    detail.get_by_role('button', name='멈춤').click()
    switch = page.get_by_role('switch', name='처리 중 소스도 보기')
    switch.click()
    check(page.locator('.src-row').count() == 3, '처리 중 소스 숨기기가 줄을 빼지 않습니다')
    switch.click()
    page.locator('.src-row').nth(3).wait_for()


def long_source(env, page, ctx):
    name = f'긴 이름 소스 {ctx["width"]} {time.time_ns() % 100000}'
    target = env.dev.project(name, 'longform', f'긴 이름 대분류 {name}')
    env.seed.media(target, LONG_FILE, probe=LONG_PROBE)
    page.goto(f'{env.dev.url}/library?scope={target["category_id"]}')
    row = page.get_by_role('region', name=LONG_FILE)
    row.wait_for()
    head = row.locator('.src-head .meta').inner_text()
    check('3840×2160' in head and '59.94 fps' in head, f'긴 이름 소스 행에 원본 해상도와 fps가 없습니다: {head}')
    check('1920×1080' not in head, f'긴 이름 소스 행에 다른 해상도가 섞였습니다: {head}')
    check(page.evaluate(NO_OVERFLOW_JS), '긴 이름 소스 목록에서 문서 가로 스크롤이 생깁니다')


def grid(env, page, ctx):
    open_library(env, page, 'scenes')
    page.locator('.scene-grid .scene-tile').nth(4).wait_for()
    search = page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기')
    search.fill('돌진')
    page.wait_for_function('() => document.querySelectorAll(".scene-grid .scene-tile").length === 1')
    check(page.get_by_role('button', name='찾기: 돌진 조건 지우기').count() == 1, '찾기 조건 칩이 없습니다')
    page.get_by_role('complementary', name='거르기').get_by_role('button', name='보스').click()
    check(page.get_by_role('button', name='보스 조건 지우기').count() == 1, '태그 조건 칩이 없습니다')
    page.get_by_role('button', name='모두 지우기').click()
    page.wait_for_function('() => document.querySelectorAll(".scene-grid .scene-tile").length === 6')
    page.get_by_role('complementary', name='거르기').get_by_role('button', name='보스').click()
    page.wait_for_function('() => document.querySelectorAll(".scene-grid .scene-tile").length === 3')
    page.locator('.scene-grid .scene-tile .thumb').nth(1).click()
    page.get_by_role('complementary', name='씬').get_by_role('heading', name='보스 돌진').wait_for()


def grid_none(env, page, ctx):
    open_library(env, page, 'scenes')
    page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기').fill('없는 장면 이름')
    page.get_by_text('맞는 씬이 없어요').wait_for()


def empty(env, page, ctx):
    lonely = env.dev.project(f'빈 라이브러리 {ctx["width"]}', 'longform', f'빈 대분류 {ctx["width"]}')
    page.goto(f'{env.dev.url}/library?scope={lonely["category_id"]}')
    page.get_by_text('아직 올린 소스가 없어요').wait_for()
    check(page.get_by_role('link', name='올리기').count() >= 1, '빈 라이브러리에 올리기 길이 없습니다')


def loading(env, page, ctx):
    lib = env.library()
    page.route('**/api/categories/*/library', lambda route: None)
    page.goto(f'{env.dev.url}/library?scope={lib["category"]}')
    page.locator('.lib-main .skeleton').first.wait_for()
    check(page.locator('.ptop').is_visible() and page.locator('.lib-side').is_visible(), '불러오는 동안 화면 틀이 먼저 서지 않습니다')


def error(env, page, ctx):
    lib = env.library()
    calls = []
    page.route('**/api/categories/*/library', lambda route: (calls.append(1), route.fulfill(status=500, body='{}'))[1])
    page.goto(f'{env.dev.url}/library?scope={lib["category"]}')
    retry = page.get_by_role('button', name='다시 시도')
    retry.wait_for()
    before = len(calls)
    retry.click()
    page.wait_for_timeout(300)
    check(len(calls) > before and page.locator('.lib-main .load-error').count() == 1, '다시 시도가 목록을 다시 부르지 않습니다')


def label(env, page, ctx):
    media, scenes = env.fresh_source(f'label_{ctx["width"]}')
    page.goto(f'{env.dev.url}/library?scope={env.spare["category_id"]}')
    region = page.get_by_role('region', name=media['name'])
    region.locator('.scene-tile .thumb').nth(2).click()
    detail = page.get_by_role('complementary', name='씬')
    pencil = detail.get_by_role('button', name='라벨 고치기')
    pencil.click()
    box = detail.get_by_role('textbox', name='씬 라벨')
    check(box.evaluate('el => el === document.activeElement'), '라벨 칸에 초점이 없습니다')
    box.fill('바뀌면 안 됨')
    box.press('Escape')
    check(pencil.evaluate('el => el === document.activeElement'), 'Esc 뒤 초점이 라벨 고치기 단추로 돌아가지 않습니다')
    pencil.click()
    box.fill(f'검기 세 번 고침 {ctx["width"]}')
    box.press('Enter')
    detail.get_by_role('heading', name=f'검기 세 번 고침 {ctx["width"]}').wait_for()
    saved = env.dev.call('GET', f'/api/media/{media["id"]}/scenes')[2]['label']
    check(saved == f'검기 세 번 고침 {ctx["width"]}', f'라벨이 서버에 저장되지 않았습니다: {saved}')
    page.keyboard.press('Tab')
    check(page.evaluate('() => document.activeElement && document.activeElement !== document.body'), '저장 뒤 Tab이 갈 곳이 없습니다')


def resize(env, page, ctx):
    open_library(env, page, 'scenes')
    page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기').fill('보스')
    page.wait_for_function('() => document.querySelectorAll(".scene-grid .scene-tile").length === 3')
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(200)
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭에서 가로 넘침이 생깁니다')
    check(page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기').input_value() == '보스', '폭을 바꾸자 찾기 글이 사라집니다')
    check(page.locator('.lib-side').bounding_box()['width'] <= 360, '좁은 폭에서 거르기 칸이 화면보다 넓습니다')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(200)
    columns = page.locator('.lib').evaluate('el => getComputedStyle(el).gridTemplateColumns.split(" ").length')
    check(columns == 3, f'넓은 폭으로 돌아와도 세 칸이 아닙니다({columns})')


def scene_error(env, page, ctx):
    lib = env.library()
    page.route('**/api/media/*', lambda route: route.fulfill(status=500, body='{}') if route.request.method == 'GET' else route.continue_())
    page.goto(f'{env.dev.url}/m/{lib["ready"]["id"]}')
    page.get_by_role('button', name='다시 시도').wait_for()



def upload_processing(env, page, ctx):
    lib = open_library(env, page)
    row = page.locator('.src-row', has_text='field_night_run_05.mp4')
    row.get_by_text(re.compile(r'\d+%')).wait_for()
    shown = re.search(r'\d+%', row.inner_text()).group(0)
    page.goto(f'{env.dev.url}/p/{lib["other"]["id"]}')
    upload = page.locator('.up-row', has_text='field_night_run_05.mp4')
    upload.get_by_text(re.compile(r'\d+%')).wait_for(timeout=5000)
    listed = re.search(r'\d+%', upload.inner_text()).group(0)
    check(listed == shown, f'올리기 목록의 처리 중 진행률({listed})이 라이브러리({shown})와 다릅니다')
    failed = page.locator('.up-row', has_text='broken_upload_take01.mp4')
    check(failed.locator('.bar i').count() == 0, '처리 실패 줄에 가득 찬 막대가 그려집니다')

def scope_of(page):
    return page.evaluate('() => new URLSearchParams(location.search).get("scope")')


def side_of(page):
    return page.get_by_role('complementary', name='거르기')


def open_scope(env, page, query=''):
    server, ids = env.scope_server()
    page.goto(f'{server.url}/library{query}')
    side = side_of(page)
    category_button(side).wait_for()
    return server, ids, side


def focused(locator):
    return locator.evaluate('el => el === document.activeElement')


def shown_projects(side, name):
    side.get_by_role('checkbox', name=re.compile(f'^{name} 프로젝트')).first.wait_for()
    return side.get_by_role('checkbox').filter(has_text='프로젝트').count()


def check_category_list(page, holder, what):
    button = category_button(holder)
    button.click()
    listbox = holder.get_by_role('listbox', name='대분류')
    options = listbox.get_by_role('option')
    check(options.count() == len(SCOPE_NAMES), f'{what}: 대분류 option이 {options.count()}개입니다')
    rows = [(option.locator('.grow').inner_text(), option.locator('.picker-n').inner_text()) for option in options.all()]
    expected = [(name, str(SCOPE_PROJECTS.get(name, 0))) for name in sorted(SCOPE_NAMES)]
    check(rows == expected, f'{what}: 이름순이 아니거나 프로젝트 수가 다릅니다: {rows}')
    check_inside_window(page, listbox, f'{what} 목록')
    frame = listbox.bounding_box()
    row = options.first.bounding_box()['height']
    check(frame['height'] <= row * 7 + 42, f'{what}: 목록 높이 {frame["height"]}px이 option 7줄을 넘습니다(한 줄 {row}px)')
    check(listbox.evaluate('el => el.scrollHeight > el.clientHeight'), f'{what}: 12개인데 목록 안 스크롤이 없습니다')
    listbox.evaluate('el => { el.scrollTop = el.scrollHeight; }')
    last = options.last.bounding_box()
    frame = listbox.bounding_box()
    check(last['y'] >= frame['y'] - 1 and last['y'] + last['height'] <= frame['y'] + frame['height'] + 1, f'{what}: 목록 끝까지 내려도 마지막 option이 안 보입니다')
    return listbox


def scope_picker(env, page, ctx):
    page.set_viewport_size({'width': 1440, 'height': 900})
    server, ids = env.scope_server()
    page.goto(f'{server.url}/library')
    side = side_of(page)
    side.get_by_role('heading', name='범위').wait_for()
    check(side.get_by_role('radiogroup', name='대분류').count() == 0, '「범위」에 대분류 radiogroup이 남아 있습니다')
    button = category_button(side)
    check(button.count() == 1, f'「범위」의 대분류 단추가 하나가 아닙니다({button.count()})')
    check(button.bounding_box()['height'] <= 33, '「범위」 대분류 고르기가 한 줄 높이가 아닙니다')
    check(button.locator('.grow').inner_text() == '하늘' and button.inner_text().strip() == '하늘', f'기본 대분류 단추 글이 다릅니다: {button.inner_text()}')
    listbox = check_category_list(page, side, '범위')
    category_option(listbox, '타래').click()
    page.wait_for_function('id => new URLSearchParams(location.search).get("scope") === id', arg=ids['타래'])
    check(shown_projects(side, '타래') == 2, '고른 대분류의 프로젝트 목록이 아닙니다')
    check(button.inner_text().strip() == '타래', '고른 뒤 단추 글이 바뀌지 않습니다')
    check(page.evaluate('key => localStorage.getItem(key)', SCOPE_KEY) == ids['타래'], '고른 대분류를 기억하지 않습니다')
    page.goto(f'{server.url}/library')
    shown_projects(side, '타래')
    check(button.inner_text().strip() == '타래' and scope_of(page) is None, '주소 없이 다시 열면 기억한 대분류가 아닙니다')
    page.goto(f'{server.url}/library?scope={ids["나래"]}')
    shown_projects(side, '나래')
    check(button.inner_text().strip() == '나래', '주소의 scope보다 기억한 값이 앞섭니다')
    check(page.evaluate('key => localStorage.getItem(key)', SCOPE_KEY) == ids['타래'], '주소로 열기만 했는데 기억이 바뀝니다')
    page.evaluate('key => localStorage.setItem(key, "missing")', SCOPE_KEY)
    page.goto(f'{server.url}/library')
    shown_projects(side, '하늘')
    check(button.inner_text().strip() == '하늘', '사라진 id를 기억하면 프로젝트가 있는 첫 대분류가 아닙니다')
    button.click()
    category_option(side.get_by_role('listbox', name='대분류'), '가람').click()
    page.get_by_text('아직 올린 소스가 없어요').wait_for()
    check(side.get_by_role('checkbox').filter(has_text='프로젝트').count() == 0, '프로젝트 없는 대분류에 프로젝트가 보입니다')
    only = [category for category in server.call('GET', '/api/categories') if category['id'] == ids['타래']]
    page.route('**/api/categories', json_route(200, only))
    page.goto(f'{server.url}/library')
    shown_projects(side, '타래')
    button.click()
    check(side.get_by_role('listbox', name='대분류').get_by_role('option').count() == 1, '보이는 대분류가 하나일 때 목록이 하나가 아닙니다')
    page.unroute('**/api/categories')
    page.goto(f'{server.url}/')
    page.get_by_role('button', name='새 프로젝트').click()
    dialog = page.get_by_role('dialog', name='새 프로젝트')
    check(dialog.get_by_role('radiogroup', name='대분류').count() == 0, '새 프로젝트 창에 대분류 radiogroup이 남아 있습니다')
    check(category_button(dialog).inner_text().strip() == SCOPE_NAMES[0], '새 프로젝트의 기본 대분류가 바뀌었습니다')
    check_category_list(page, dialog, '새 프로젝트')


def thumb_widths(page, selector):
    return [box['width'] for box in page.locator(selector).evaluate_all('els => els.map(el => ({width: el.getBoundingClientRect().width}))')]


def grid_columns(page):
    return page.locator('.scene-grid').evaluate('el => getComputedStyle(el).gridTemplateColumns.split(" ").length')


def thumb_size(env, page, ctx):
    page.set_viewport_size({'width': 1440, 'height': 900})
    lib = open_library(env, page)
    images = '.src-strip .scene-tile .thumb img'
    page.locator(images).first.wait_for()
    check(min(thumb_widths(page, images)) >= 160, f'1440 소스 줄 씬 그림 폭이 160px 미만입니다: {thumb_widths(page, images)}')
    ready = page.get_by_role('region', name='boss_rush_take03.mp4').locator('.src-strip')
    busy = page.get_by_role('region', name='field_night_run_05.mp4').locator('.src-strip')
    bare = page.get_by_role('region', name='town_walk_A_01.mp4').locator('.src-strip')
    heights = [strip.bounding_box()['height'] for strip in (ready, busy, bare)]
    check(max(heights) - min(heights) <= 1, f'소스 줄 높이가 상태마다 다릅니다(준비, 처리 중, 씬 없음): {heights}')
    page.goto(f'{env.dev.url}/library?scope={lib["category"]}&view=scenes')
    page.locator('.scene-grid .scene-tile').nth(4).wait_for()
    check(grid_columns(page) == 2, f'1440 씬 격자가 두 열이 아닙니다({grid_columns(page)})')
    widths = thumb_widths(page, '.scene-grid .scene-tile')
    check(min(widths) >= 250, f'1440 씬 격자 타일 폭이 250px 미만입니다: {widths}')
    page.set_viewport_size({'width': 1100, 'height': 800})
    page.wait_for_timeout(200)
    check(grid_columns(page) == 2, f'1100 씬 격자가 두 열이 아닙니다({grid_columns(page)})')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(200)
    check(page.evaluate(NO_OVERFLOW_JS), '390 씬 격자에서 문서 가로 스크롤이 생깁니다')
    page.goto(f'{env.dev.url}/library?scope={lib["category"]}')
    page.locator(images).first.wait_for()
    check(page.evaluate(NO_OVERFLOW_JS), '390 소스 줄에서 문서 가로 스크롤이 생깁니다')
    check(min(thumb_widths(page, images)) >= 160, f'390 소스 줄 씬 그림 폭이 160px 미만입니다: {thumb_widths(page, images)}')
    check(ready.evaluate('el => el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX === "auto"'), '390 소스 줄이 줄 안 가로 스크롤이 아닙니다')


def scope_focus(env, page, ctx):
    server, ids, side = open_scope(env, page)
    button = category_button(side)
    button.click()
    listbox = side.get_by_role('listbox', name='대분류')
    check(focused(category_option(listbox, '하늘')), '펼치면 고른 option에 초점이 없습니다')
    category_option(listbox, '타래').click()
    check(listbox.count() == 0 and focused(button), '고른 뒤 초점이 대분류 단추로 돌아가지 않습니다')
    button.click()
    page.keyboard.press('Escape')
    check(listbox.count() == 0 and focused(button), 'Esc로 닫은 뒤 초점이 대분류 단추로 돌아가지 않습니다')
    button.click()
    page.locator('.lib-bar').click(position={'x': 2, 'y': 2})
    check(listbox.count() == 0, '바깥을 눌러도 목록이 닫히지 않습니다')
    page.goto(f'{server.url}/')
    page.get_by_role('button', name='새 프로젝트').click()
    dialog = page.get_by_role('dialog', name='새 프로젝트')
    inner = category_button(dialog)
    inner.click()
    category_option(dialog.get_by_role('listbox', name='대분류'), '나래').click()
    check(dialog.count() == 1 and focused(inner) and inner.inner_text().strip() == '나래', '새 프로젝트 창에서 고른 뒤 초점이 대분류 단추에 없습니다')
    inner.click()


def scope_keys(env, page, ctx):
    server, ids, side = open_scope(env, page)
    button = category_button(side)
    button.focus()
    page.keyboard.press('ArrowDown')
    listbox = side.get_by_role('listbox', name='대분류')
    check(focused(category_option(listbox, '하늘')), '아래 화살표로 열면 고른 option에 초점이 없습니다')
    page.keyboard.press('ArrowUp')
    check(focused(category_option(listbox, '파도')), '위 화살표가 앞 option으로 가지 않습니다')
    page.keyboard.press('ArrowUp')
    check(focused(category_option(listbox, '타래')), '위 화살표를 다시 눌러도 앞 option으로 가지 않습니다')
    page.keyboard.press('Enter')
    page.wait_for_function('id => new URLSearchParams(location.search).get("scope") === id', arg=ids['타래'])
    check(listbox.count() == 0 and focused(button), 'Enter로 고른 뒤 초점이 대분류 단추에 없습니다')
    shown_projects(side, '타래')
    page.keyboard.press('Tab')
    check(side.get_by_role('checkbox').first.evaluate('el => el === document.activeElement'), 'Tab이 대분류 단추 다음의 프로젝트 칸으로 가지 않습니다')
    page.keyboard.press('Shift+Tab')
    check(focused(button), 'Shift+Tab이 대분류 단추로 돌아오지 않습니다')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Tab')
    check(listbox.count() == 0 and side.get_by_role('checkbox').first.evaluate('el => el === document.activeElement'), '펼친 채 Tab이면 닫히고 다음 칸으로 가야 합니다')
    button.focus()
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Escape')
    check(listbox.count() == 0 and focused(button) and scope_of(page) == ids['타래'], 'Esc가 목록만 닫지 않습니다')
    page.goto(f'{server.url}/')
    opener = page.get_by_role('button', name='새 프로젝트')
    opener.click()
    dialog = page.get_by_role('dialog', name='새 프로젝트')
    inner = category_button(dialog)
    page.keyboard.press('Tab')
    check(focused(inner), '새 프로젝트 창에서 이름 다음 Tab이 대분류 단추가 아닙니다')
    page.keyboard.press('Enter')
    check(dialog.get_by_role('listbox', name='대분류').count() == 1, 'Enter로 대분류 목록이 열리지 않습니다')
    page.keyboard.press('Escape')
    check(dialog.count() == 1 and dialog.get_by_role('listbox').count() == 0 and focused(inner), '첫 Esc는 대분류 목록만 닫아야 합니다')
    page.keyboard.press('Escape')
    check(dialog.count() == 0 and focused(opener), '둘째 Esc는 창을 닫고 새 프로젝트 단추로 돌아가야 합니다')


def long_categories(server, ids):
    categories = server.call('GET', '/api/categories')
    return [{**category, 'name': LONG_CATEGORY} if category['id'] == ids['하늘'] else category for category in categories]


def check_long_picker(page, holder, what):
    button = category_button(holder)
    button.click()
    holder.get_by_role('option').filter(has_text=LONG_CATEGORY).click()
    name = button.locator('.grow')
    check(name.evaluate('el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis"'), f'{what}: 긴 이름이 단추에서 말줄임이 아닙니다')
    check(name.evaluate(LINES_JS) == 1, f'{what}: 긴 이름 단추가 한 줄이 아닙니다')
    check_inside_window(page, button, f'{what} 단추')
    button.click()
    listbox = holder.get_by_role('listbox', name='대분류')
    check_inside_window(page, listbox, f'{what} 목록')
    long_option = listbox.get_by_role('option').filter(has_text=LONG_CATEGORY)
    long_option.scroll_into_view_if_needed()
    check(long_option.locator('.grow').evaluate(LINES_JS) == 1, f'{what}: 긴 이름 option이 한 줄이 아닙니다')
    count = long_option.locator('.picker-n').bounding_box()
    frame = listbox.bounding_box()
    check(count['x'] + count['width'] <= frame['x'] + frame['width'], f'{what}: 프로젝트 수가 목록 밖으로 밀립니다')
    check(listbox.evaluate('el => el.scrollWidth <= el.clientWidth'), f'{what}: 목록 안 가로 넘침이 있습니다')
    check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 문서 가로 스크롤이 생깁니다')


def scope_narrow(env, page, ctx):
    server, ids = env.scope_server()
    page.route('**/api/categories', json_route(200, long_categories(server, ids)))
    for width, height in [(360, 800), (390, 844)]:
        page.set_viewport_size({'width': width, 'height': height})
        page.goto(f'{server.url}/library')
        side = side_of(page)
        category_button(side).wait_for()
        check_long_picker(page, side, f'{width} 범위')
        page.goto(f'{server.url}/')
        page.get_by_role('button', name='새 프로젝트').click()
        check_long_picker(page, page.get_by_role('dialog', name='새 프로젝트'), f'{width} 새 프로젝트')
    page.goto(f'{server.url}/library')
    category_button(side_of(page)).click()


def scope_resize(env, page, ctx):
    page.set_viewport_size({'width': 1440, 'height': 900})
    server, ids, side = open_scope(env, page)
    button = category_button(side)
    search = page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기')
    pick_category(side, '타래')
    shown_projects(side, '타래')
    search.fill('남아야 할 글')
    button.click()
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_function('sel => !document.querySelector(sel)', arg=OPEN_LIST)
    check(button.inner_text().strip() == '타래' and search.input_value() == '남아야 할 글', '폭을 바꾸자 고른 대분류나 입력이 사라집니다')
    check(page.evaluate(NO_OVERFLOW_JS), '좁힌 뒤 문서 가로 스크롤이 생깁니다')
    button.click()
    check_inside_window(page, side.get_by_role('listbox', name='대분류'), '좁힌 뒤 목록')
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.wait_for_function('sel => !document.querySelector(sel)', arg=OPEN_LIST)
    check(page.locator('.lib').evaluate('el => getComputedStyle(el).gridTemplateColumns.split(" ").length') == 3, '넓힌 뒤 세 칸이 아닙니다')
    page.goto(f'{server.url}/')
    page.get_by_role('button', name='새 프로젝트').click()
    dialog = page.get_by_role('dialog', name='새 프로젝트')
    title = dialog.get_by_role('textbox', name='프로젝트 이름')
    title.fill('쓰다 만 이름')
    category_button(dialog).click()
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_function('sel => !document.querySelector(sel)', arg=OPEN_LIST)
    check(dialog.count() == 1 and title.input_value() == '쓰다 만 이름', '폭을 바꾸자 새 프로젝트 창의 입력이 사라집니다')
    check_inside_window(page, dialog, '좁힌 뒤 새 프로젝트 창')


STATES = [
    ('upload-processing', upload_processing, ()), ('library-entry', entry, ()),
    ('library-sources', sources, ()), ('library-source-long', long_source, ()), ('library-grid', grid, ()), ('library-grid-none', grid_none, ()), ('library-empty', empty, ()),
    ('library-loading', loading, ()), ('library-error', error, ('failed',)), ('library-label', label, ()), ('source-error', scene_error, ('failed',)),
]
