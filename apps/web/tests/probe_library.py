import time

import re

from probe_support import check, json_route

NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'


class Env:
    def __init__(self, dev, google, seed):
        self.dev = dev
        self.google = google
        self.seed = seed
        self.lib = None

    def library(self):
        if self.lib is None:
            self.lib = self.seed.library('라이브러리 시험')
            self.lib['category'] = self.lib['main']['category_id']
        return self.lib

    def fresh_source(self, name):
        if not hasattr(self, 'spare'):
            self.spare = self.dev.project('원본 시험', 'trailer', '원본 시험')
        media = self.seed.media(self.spare, f'{name}_{time.time_ns()}.mp4')
        from probe_media import label_scenes
        return media, label_scenes(self.dev, media)


def open_library(env, page, view=None):
    lib = env.library()
    page.goto(f'{env.dev.url}/library?scope={lib["category"]}' + (f'&view={view}' if view else ''))
    page.locator('.src-row, .scene-tile').first.wait_for()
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
    check(page.get_by_role('region', name='town_walk_A_01.mp4').get_by_text('씬이 없어요').count() == 1, '씬 없는 소스에 안내가 없습니다')
    ready = page.get_by_role('region', name='boss_rush_take03.mp4')
    tile = ready.locator('.scene-tile .thumb').nth(1)
    box = tile.bounding_box()
    page.mouse.move(box['x'] + 4, box['y'] + box['height'] / 2)
    first = tile.locator('img').get_attribute('src')
    page.mouse.move(box['x'] + box['width'] - 4, box['y'] + box['height'] / 2)
    page.wait_for_timeout(100)
    check(tile.locator('.scrub-time').count() == 1 and tile.locator('img').get_attribute('src') != first, '썸네일 띠 스크럽이 그림을 바꾸지 않습니다')
    page.mouse.move(0, 0)
    ready.locator('.scene-tile .thumb').first.click()
    detail = page.get_by_role('complementary', name='씬')
    detail.get_by_role('heading', name='보스 등장').wait_for()
    check(detail.locator('video').get_attribute('src') is not None, '고른 씬의 클립이 재생기에 없습니다')
    detail.get_by_role('button', name='재생').click()
    page.wait_for_function('() => { const v = document.querySelector(".lib-detail video"); return v && v.currentTime > 0.2; }', timeout=5000)
    detail.get_by_role('button', name='멈춤').click()
    switch = page.get_by_role('switch', name='처리 중 소스도 보기')
    switch.click()
    check(page.locator('.src-row').count() == 3, '처리 중 소스 숨기기가 줄을 빼지 않습니다')
    switch.click()
    page.locator('.src-row').nth(3).wait_for()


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
    page.wait_for_function('() => document.querySelectorAll(".scene-grid .scene-tile").length === 5')
    page.get_by_role('complementary', name='거르기').get_by_role('button', name='보스').click()
    page.wait_for_function('() => document.querySelectorAll(".scene-grid .scene-tile").length === 3')
    page.locator('.scene-grid .scene-tile .thumb').nth(1).click()
    page.get_by_role('complementary', name='씬').get_by_role('heading', name='보스 돌진').wait_for()


def grid_none(env, page, ctx):
    open_library(env, page, 'scenes')
    page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기').fill('없는 장면 이름')
    page.get_by_text('맞는 씬이 없어요').wait_for()


def empty(env, page, ctx):
    lonely = env.dev.project(f'빈 라이브러리 {ctx["width"]}', 'trailer', f'빈 대분류 {ctx["width"]}')
    page.goto(f'{env.dev.url}/library?scope={lonely["category_id"]}')
    page.get_by_text('아직 올린 소스가 없어요').wait_for()
    check(page.get_by_role('link', name='올리기').count() >= 1, '빈 라이브러리에 올리기 길이 없습니다')


def loading(env, page, ctx):
    lib = env.library()
    page.route('**/api/scenes?*', lambda route: None)
    page.goto(f'{env.dev.url}/library?scope={lib["category"]}')
    page.locator('.lib-main .skeleton').first.wait_for()
    check(page.locator('.ptop').is_visible() and page.locator('.lib-side').is_visible(), '불러오는 동안 화면 틀이 먼저 서지 않습니다')


def error(env, page, ctx):
    lib = env.library()
    calls = []
    page.route('**/api/scenes?*', lambda route: (calls.append(1), route.fulfill(status=500, body='{}'))[1])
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

STATES = [
    ('upload-processing', upload_processing, ()),
    ('library-sources', sources, ()), ('library-grid', grid, ()), ('library-grid-none', grid_none, ()), ('library-empty', empty, ()),
    ('library-loading', loading, ()), ('library-error', error, ('failed',)), ('library-label', label, ()), ('source-error', scene_error, ('failed',)),
]
