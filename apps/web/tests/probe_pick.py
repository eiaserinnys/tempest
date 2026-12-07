import json
import re
import time
from datetime import datetime, timedelta
from urllib.parse import urlsplit

from probe_media import upload
from probe_support import LINES_JS, LONG_FILE, LONG_TITLE, check, check_inside_window, check_opens_in_window, json_route

NAMES = ['나비.mp4', '가을.mp4', '다리.mp4']
NEWEST_FIRST = ['다리.mp4', '가을.mp4', '나비.mp4']
BY_NAME = ['가을.mp4', '나비.mp4', '다리.mp4']
USED_TITLE = '타임라인에서 쓰는 소스라 뺄 수 없어요'
BULK = re.compile(r'^보이는 소스 (\d+)개 모두 담기$')
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'


def add_source(env, server, project, name):
    item = upload(server, project['id'], name, f'{name}-{project["id"]}'.encode() * 64)
    env.seed.worker.drain()
    return item


def seed(env, title='담을 프로젝트 P', names=NAMES):
    category = f'담기 시험 {time.time_ns()}'
    store = env.dev.project('담기 원본', 'longform', category)
    target = env.dev.project(title, 'longform', category)
    sources = {name: add_source(env, env.google if index == 1 else env.dev, store, name) for index, name in enumerate(names)}
    return {'scope': target['category_id'], 'target': target, 'sources': sources}


def library_of(env, data):
    return {item['id']: item for item in env.dev.call('GET', f'/api/projects/{data["target"]["id"]}/library')}


def add_by_api(env, data, *names):
    env.dev.call('POST', f'/api/projects/{data["target"]["id"]}/library', {'media_ids': [data['sources'][name]['id'] for name in names]})


def open_pick(env, page, data, to=True, view=None, size=(1440, 900)):
    page.set_viewport_size({'width': size[0], 'height': size[1]})
    query = f'?scope={data["scope"]}'
    if to:
        query += f'&to={data["target"]["id"] if to is True else to}'
    if view:
        query += f'&view={view}'
    page.goto(f'{env.dev.url}/library{query}')
    page.locator('.src-name, .scene-grid .scene-tile').first.wait_for()
    page.evaluate('() => document.fonts.ready.then(() => true)')


def until(page, condition, message):
    for _ in range(80):
        if condition():
            return
        page.wait_for_timeout(100)
    raise AssertionError(message)


def picker(page):
    return page.get_by_role('button', name=re.compile('^담을 프로젝트 '))


def row(page, name):
    return page.get_by_role('region', name=name, exact=True)


def row_button(page, name, label):
    return row(page, name).locator('.src-head').get_by_role('button', name=label, exact=True)


def row_names(page):
    return page.locator('.src-row .src-name').all_inner_texts()


def bulk(page):
    return page.get_by_role('button', name=BULK)


def unpicked_switch(page):
    return page.get_by_role('switch', name='안 담은 것만')


def radio(page, group, name):
    return page.get_by_role('radiogroup', name=group).get_by_role('radio', name=name, exact=True)


def source_count(page):
    return page.get_by_role('radiogroup', name='보기').get_by_role('radio', name='소스별').locator('.n').inner_text()


def focused(locator):
    return locator.evaluate('el => el === document.activeElement')


def check_no_pick_controls(page, what):
    for label in ['담기', '담김', '이 소스 담기']:
        check(page.get_by_role('button', name=label, exact=True).count() == 0, f'{what}: 「{label}」 단추가 보입니다')
    check(bulk(page).count() == 0, f'{what}: 모두 담기가 보입니다')
    check(page.get_by_role('link', name='편집으로 돌아가기').count() == 0, f'{what}: 편집으로 돌아가기가 보입니다')
    check(unpicked_switch(page).count() == 0, f'{what}: 「안 담은 것만」이 보입니다')


def pick(env, page, ctx):
    data = seed(env)
    open_pick(env, page, data)
    check(picker(page).count() == 1 and data['target']['title'] in picker(page).inner_text(), '담을 프로젝트 단추가 P가 아닙니다')
    for name in NAMES:
        row_button(page, name, '담기').wait_for()
    row_button(page, '나비.mp4', '담기').click()
    row_button(page, '나비.mp4', '담김').wait_for()
    check(row_button(page, '나비.mp4', '담김').get_attribute('aria-pressed') == 'true', '「담김」이 눌림 상태가 아닙니다')
    check(list(library_of(env, data)) == [data['sources']['나비.mp4']['id']], f'GET library가 담은 소스 1개가 아닙니다: {list(library_of(env, data))}')
    by = next(item['uploaded_by'] for item in env.dev.call('GET', '/api/media') if item['id'] == data['sources']['가을.mp4']['id'])
    uploader = by.removeprefix('agent:').split('@')[0]
    page.get_by_role('complementary', name='거르기').get_by_role('checkbox', name=re.compile(uploader)).click()
    until(page, lambda: page.locator('.src-row').count() == 2, f'올린 사람 {uploader}를 꺼도 줄이 둘이 아닙니다')
    waiting = page.locator('.src-head').get_by_role('button', name='담기', exact=True).count()
    number = int(BULK.match(bulk(page).inner_text().strip()).group(1))
    check(number == waiting == 1, f'모두 담기의 수 {number}가 보이는 줄 중 안 담은 수 {waiting}와 다릅니다')
    before = len(library_of(env, data))
    bulk(page).click()
    until(page, lambda: len(library_of(env, data)) == before + number, f'모두 담기 뒤 GET library가 {number}만큼 늘지 않습니다')
    row_button(page, '다리.mp4', '담김').wait_for()
    check(data['sources']['가을.mp4']['id'] not in library_of(env, data), '거른 소스까지 담았습니다')
    open_pick(env, page, data, to=False)
    check(picker(page).count() == 1 and '고르지 않음' in picker(page).inner_text(), '담을 프로젝트가 「고르지 않음」이 아닙니다')
    check_no_pick_controls(page, 'to 없이')
    picker(page).click()
    options = page.get_by_role('listbox', name='담을 프로젝트').get_by_role('option').all_inner_texts()
    check([text.strip() for text in options] == ['고르지 않음', '담기 원본', data['target']['title']], f'담을 프로젝트 목록이 다릅니다: {options}')
    page.get_by_role('option', name=data['target']['title']).click()
    row_button(page, '가을.mp4', '담기').wait_for()
    page.get_by_role('radiogroup', name='보기').get_by_role('radio', name='씬 격자').click()
    check(f'to={data["target"]["id"]}' in page.url, '씬 격자로 바꾸자 to가 사라집니다')
    page.get_by_role('radiogroup', name='보기').get_by_role('radio', name='소스별').click()
    check(f'to={data["target"]["id"]}' in page.url, '소스별로 바꾸자 to가 사라집니다')
    other = env.dev.project('다른 범위 프로젝트', 'longform', f'다른 범위 {time.time_ns()}')
    side = page.get_by_role('complementary', name='거르기')
    side.get_by_role('button', name=re.compile('^대분류 ')).click()
    category = next(c['name'] for c in env.dev.call('GET', '/api/categories') if c['id'] == other['category_id'])
    page.reload()
    side.get_by_role('button', name=re.compile('^대분류 ')).click()
    side.get_by_role('option', name=re.compile(re.escape(category))).click()
    until(page, lambda: other['category_id'] in page.url, '범위를 바꾸지 못했습니다')
    check('to=' not in page.url, '범위를 바꿨는데 to가 남습니다')


def filters(env, page, ctx):
    data = seed(env)
    open_pick(env, page, data)
    row_button(page, '나비.mp4', '담기').click()
    row_button(page, '나비.mp4', '담김').wait_for()
    check(source_count(page) == '3', f'소스별 수가 3이 아닙니다: {source_count(page)}')
    unpicked_switch(page).click()
    until(page, lambda: row(page, '나비.mp4').count() == 0, '「안 담은 것만」에서 담긴 줄이 빠지지 않습니다')
    check(source_count(page) == '2', f'「안 담은 것만」의 소스별 수가 2가 아닙니다: {source_count(page)}')
    check(bulk(page).inner_text().strip() == '보이는 소스 2개 모두 담기', f'모두 담기의 수가 다릅니다: {bulk(page).inner_text()}')
    unpicked_switch(page).click()
    check(radio(page, '올린 날', '전체').get_attribute('aria-checked') == 'true', '올린 날의 기본이 전체가 아닙니다')
    radio(page, '올린 날', '오늘').click()
    check(page.locator('.src-row').count() == 3, '「오늘」에서 방금 올린 소스가 모두 보이지 않습니다')
    check(radio(page, '정렬', '최신순').get_attribute('aria-checked') == 'true', '정렬의 기본이 최신순이 아닙니다')
    check(row_names(page) == NEWEST_FIRST, f'최신순이 올린 순서의 역순이 아닙니다: {row_names(page)}')
    radio(page, '정렬', '이름순').click()
    check(row_names(page) == BY_NAME, f'이름순이 한국어 정렬이 아닙니다: {row_names(page)}')
    radio(page, '정렬', '최신순').click()
    check(row_names(page) == NEWEST_FIRST, f'최신순으로 돌아오지 않습니다: {row_names(page)}')
    page.get_by_role('radiogroup', name='보기').get_by_role('radio', name='씬 격자').click()
    check(page.get_by_role('radiogroup', name='정렬').count() == 1, '씬 격자에 정렬 칸이 없습니다')
    tiles = page.locator('.scene-grid .scene-tile')
    until(page, lambda: tiles.count() == 15, f'씬 격자 타일이 15개가 아닙니다: {tiles.count()}')
    sources = page.locator('.scene-grid .tile-src > .ell:last-child')
    for name, order in [('이름순', BY_NAME), ('최신순', NEWEST_FIRST)]:
        radio(page, '정렬', name).click()
        expected = [item for item in order for _ in range(5)]
        until(page, lambda: sources.all_inner_texts() == expected, f'씬 격자 {name}이 소스 순서를 따르지 않습니다: {sources.all_inner_texts()}')
    unpicked_switch(page).click()
    until(page, lambda: tiles.count() == 10, f'「안 담은 것만」이 씬 격자에 미치지 않습니다: {tiles.count()}')
    unpicked_switch(page).click()
    until(page, lambda: tiles.count() == 15, f'스위치를 끈 씬 격자 타일이 15개가 아닙니다: {tiles.count()}')
    page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기').fill('나비')
    page.wait_for_timeout(1000)
    captions = page.locator('.scene-grid .tile-src > .ell:last-child').all_inner_texts()
    check(tiles.count() == 5 and set(captions) == {'나비.mp4'}, f'씬 격자 「나비」 찾기에 나비.mp4의 씬이 보이지 않습니다: {tiles.count()}칸 {set(captions)}')
    unpicked_switch(page).click()
    until(page, lambda: tiles.count() == 0, f'담은 나비를 뺐는데 씬 격자가 0칸이 아닙니다: {tiles.count()}')
    check(bulk(page).inner_text().strip() == '보이는 소스 0개 모두 담기', f'씬 격자에 없는 소스를 모두 담기가 셉니다: {bulk(page).inner_text()}')
    page.clock.set_fixed_time(datetime.now() + timedelta(days=10))
    open_pick(env, page, data)
    radio(page, '올린 날', '7일').click()
    page.get_by_text('맞는 소스가 없어요').wait_for()
    check(page.locator('.src-row').count() == 0, '열흘 뒤 「7일」에 줄이 남아 있습니다')
    check(bulk(page).is_disabled(), '담을 것이 0개인데 모두 담기가 눌립니다')
    radio(page, '올린 날', '30일').click()
    until(page, lambda: page.locator('.src-row').count() == 3, '열흘 뒤 「30일」에 모든 줄이 보이지 않습니다')


def remove(env, page, ctx):
    data = seed(env)
    target = data['target']
    add_by_api(env, data, '나비.mp4', '가을.mp4')
    scenes = env.dev.call('GET', f'/api/media/{data["sources"]["다리.mp4"]["id"]}/scenes')
    env.seed.timeline(target, scenes, cuts=1)
    open_pick(env, page, data)
    row_button(page, '나비.mp4', '담김').click()
    row_button(page, '나비.mp4', '담기').wait_for()
    check(data['sources']['나비.mp4']['id'] not in library_of(env, data), '「담김」을 눌러도 GET library에 남아 있습니다')
    used = row_button(page, '다리.mp4', '담김')
    check(used.is_disabled() and used.get_attribute('title') == USED_TITLE, '쓰는 소스의 「담김」이 막혀 있지 않거나 까닭이 없습니다')
    count = len(library_of(env, data))
    used.click(force=True)
    page.wait_for_timeout(300)
    check(len(library_of(env, data)) == count, '쓰는 소스의 「담김」을 누르자 GET library 수가 바뀝니다')
    row(page, '나비.mp4').locator('.scene-tile .thumb').first.click()
    detail = page.get_by_role('complementary', name='씬')
    detail.get_by_role('button', name='이 소스 담기').click()
    until(page, lambda: data['sources']['나비.mp4']['id'] in library_of(env, data), '상세 칸의 「이 소스 담기」가 담지 않습니다')
    detail.get_by_role('button', name='담김').wait_for()
    row_button(page, '나비.mp4', '담김').click()
    row_button(page, '나비.mp4', '담기').wait_for()
    page.route(f'**/api/projects/{target["id"]}/library', lambda route: route.fulfill(status=500, body='{}') if route.request.method == 'POST' else route.continue_())
    row_button(page, '나비.mp4', '담기').click()
    page.locator('.toast', has_text='담지 못했어요').wait_for()
    check(row_button(page, '나비.mp4', '담기').count() == 1, '담기에 실패했는데 줄이 「담기」가 아닙니다')
    check(data['sources']['나비.mp4']['id'] not in library_of(env, data), '실패한 담기가 서버에 남았습니다')
    page.get_by_role('link', name='편집으로 돌아가기').click()
    until(page, lambda: urlsplit(page.url).path == f'/p/{target["id"]}/edit', f'편집으로 돌아가지 않습니다: {page.url}')
    page.go_back()
    row_button(page, '가을.mp4', '담김').wait_for()
    row_button(page, '나비.mp4', '담기').click()
    page.locator('.toast', has_text='담지 못했어요').wait_for()


def exceptions(env, page, ctx):
    data = seed(env)
    open_pick(env, page, data, to='없는-프로젝트')
    check('고르지 않음' in picker(page).inner_text(), '범위에 없는 to가 「고르지 않음」이 아닙니다')
    check_no_pick_controls(page, '범위에 없는 to')

    def undated(route):
        response = route.fetch()
        body = response.json()
        media = [{**item, 'created_at': None} if item['id'] == data['sources']['다리.mp4']['id'] else item for item in body['media']]
        route.fulfill(response=response, body=json.dumps({**body, 'media': media}))

    page.route('**/api/categories/*/library', undated)
    open_pick(env, page, data)
    check(row_names(page) == ['가을.mp4', '나비.mp4', '다리.mp4'], f'올린 시각이 빈 소스가 최신순 맨 뒤가 아닙니다: {row_names(page)}')
    radio(page, '올린 날', '30일').click()
    check(row_names(page) == ['가을.mp4', '나비.mp4'], f'올린 시각이 빈 소스가 「전체」 밖에서 보입니다: {row_names(page)}')
    page.unroute('**/api/categories/*/library')
    page.route('**/api/me', json_route(200, {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}))
    open_pick(env, page, data)
    check(picker(page).count() == 0, '작업자에게 담을 프로젝트 고르기가 보입니다')
    check_no_pick_controls(page, '작업자')
    for group in ['올린 날', '정렬']:
        check(page.get_by_role('radiogroup', name=group).count() == 1, f'작업자에게 「{group}」이 없습니다')


def loading(env, page, ctx):
    data = seed(env)
    page.route(f'**/api/projects/{data["target"]["id"]}/library', lambda route: None)
    open_pick(env, page, data)
    check(row_button(page, '나비.mp4', '담기').is_disabled(), '담은 목록을 받는 동안 담기가 눌립니다')
    check(row(page, '나비.mp4').locator('.src-head .spin').count() == 1, '담은 목록을 받는 동안 진행 표시가 없습니다')
    check(unpicked_switch(page).count() == 1, '담은 목록을 받는 동안 「안 담은 것만」이 없습니다')

    def bar(_):
        page.wait_for_timeout(200)
        return {'첫 줄 top': page.locator('.src-row').first.bounding_box()['y'], '담을 프로젝트 폭': page.locator('.pick-target').bounding_box()['width']}

    before, after = around_load(env, page, data, (390, 844), bar)
    check(before == after, f'390: 받는 동안과 받은 뒤 막대 배치가 다릅니다: {before} -> {after}')
    before, after = around_load(env, page, data, (1440, 900), bar)
    check(before['담을 프로젝트 폭'] == after['담을 프로젝트 폭'], f'1440: 받는 동안과 받은 뒤 담을 프로젝트 폭이 다릅니다: {before} -> {after}')


def around_load(env, page, data, size, look):
    url = f'**/api/projects/{data["target"]["id"]}/library'
    held = []
    page.unroute(url)
    page.route(url, lambda route: held.append(route) if route.request.method == 'GET' else route.continue_())
    open_pick(env, page, data, size=size)
    loading_look = look('loading')
    for route in held:
        route.continue_()
    bulk(page).wait_for()
    ready_look = look('ready')
    page.unroute(url)
    return loading_look, ready_look


def check_spins(page, button, what):
    width = button().bounding_box()['width']
    check(button().locator('.spin').count() == 0, f'{what}: 누르기 전에 진행 표시가 있습니다')
    button().click()
    page.wait_for_timeout(300)
    spins = button().locator('.spin').count()
    check(spins == 1, f'{what}: 요청 중 진행 표시가 하나가 아닙니다: {spins}')
    check(abs(button().bounding_box()['width'] - width) <= 0.5, f'{what}: 요청 중 폭이 바뀝니다: {width} -> {button().bounding_box()["width"]}')


def pending(env, page, ctx):
    data = seed(env)
    page.route(f'**/api/projects/{data["target"]["id"]}/library', lambda route: None if route.request.method == 'POST' else route.continue_())
    open_pick(env, page, data)
    row_button(page, '나비.mp4', '담기').wait_for()
    check_spins(page, lambda: row_button(page, '나비.mp4', '담기'), '줄 「담기」')
    open_pick(env, page, data)
    row_button(page, '나비.mp4', '담기').wait_for()
    check_spins(page, lambda: bulk(page), '모두 담기')


def list_position(env, page, ctx):
    data = seed(env)
    listbox = page.get_by_role('listbox', name='담을 프로젝트')
    for size, still in [((390, 844), False), ((1440, 900), True)]:
        open_pick(env, page, data, size=size)
        row_button(page, '나비.mp4', '담기').wait_for()
        check_opens_in_window(page, picker(page), listbox, f'{size[0]} 담을 프로젝트', still)


def focus_14(env, page, ctx):
    data = seed(env)
    open_pick(env, page, data, to=False)
    picker(page).click()
    check(focused(page.get_by_role('option', name='고르지 않음')), '펼치면 고른 option에 초점이 없습니다')
    page.get_by_role('option', name=data['target']['title']).click()
    check(focused(picker(page)), '고른 뒤 초점이 담을 프로젝트 단추로 돌아가지 않습니다')
    first = row_button(page, '다리.mp4', '담기')
    first.focus()
    page.keyboard.press('Enter')
    row_button(page, '다리.mp4', '담김').wait_for()
    check(focused(row_button(page, '다리.mp4', '담김')), '담은 뒤 초점이 같은 단추에 없습니다')
    unpicked_switch(page).click()
    row_button(page, '가을.mp4', '담기').focus()
    page.keyboard.press('Enter')
    until(page, lambda: row(page, '가을.mp4').count() == 0, '담은 줄이 빠지지 않습니다')
    check(focused(row_button(page, '나비.mp4', '담기')), '담은 줄이 빠진 뒤 초점이 다음 줄의 담기에 없습니다')
    bulk(page).focus()
    page.keyboard.press('Enter')
    page.get_by_role('button', name='보이는 소스 0개 모두 담기').wait_for()
    check(focused(bulk(page)), '모두 담은 뒤 초점이 사라집니다')


def keys_15(env, page, ctx):
    data = seed(env)
    open_pick(env, page, data)
    row_button(page, '나비.mp4', '담기').wait_for()
    picker(page).focus()
    page.keyboard.press('ArrowDown')
    listbox = page.get_by_role('listbox', name='담을 프로젝트')
    page.keyboard.press('Escape')
    check(listbox.count() == 0 and focused(picker(page)) and f'to={data["target"]["id"]}' in page.url, 'Esc가 목록만 닫지 않습니다')
    page.keyboard.press('Tab')
    check(focused(bulk(page)), '담을 프로젝트 다음 Tab이 모두 담기가 아닙니다')
    page.keyboard.press('Tab')
    check(focused(page.get_by_role('link', name='편집으로 돌아가기')), '모두 담기 다음 Tab이 편집으로 돌아가기가 아닙니다')
    row(page, '다리.mp4').locator('.src-name').focus()
    page.keyboard.press('Tab')
    check(focused(row_button(page, '다리.mp4', '담기')), '소스 이름 다음 Tab이 담기가 아닙니다')


def check_pick_fits(page, data, what):
    check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 문서 가로 스크롤이 생깁니다')
    picker(page).evaluate('el => el.scrollIntoView({block: "center"})')
    check_inside_window(page, picker(page), f'{what} 담을 프로젝트 단추')
    check(picker(page).locator('.grow').evaluate(LINES_JS) == 1, f'{what}: 긴 프로젝트 이름이 한 줄이 아닙니다')
    for item in [bulk(page), page.get_by_role('link', name='편집으로 돌아가기'), *page.locator('.src-head button[aria-pressed]').all()]:
        box = item.bounding_box()
        check(box['x'] >= 0 and box['x'] + box['width'] <= page.viewport_size['width'] and box['height'] <= 33, f'{what}: 단추가 밀리거나 두 줄입니다: {box}')


def narrow_16(env, page, ctx):
    data = seed(env, LONG_TITLE, [LONG_FILE, '가을.mp4'])
    open_pick(env, page, data, size=(360, 800))
    row_button(page, LONG_FILE, '담기').wait_for()
    check_pick_fits(page, data, '360')
    picker(page).click()
    check_inside_window(page, page.get_by_role('listbox', name='담을 프로젝트'), '360 목록')
    check(page.evaluate(NO_OVERFLOW_JS), '360 목록을 펼치면 문서 가로 스크롤이 생깁니다')
    page.keyboard.press('Escape')
    row(page, LONG_FILE).locator('.scene-tile .thumb').first.click()
    page.get_by_role('complementary', name='씬').get_by_role('button', name='이 소스 담기').wait_for()
    check(page.evaluate(NO_OVERFLOW_JS), '360 상세 칸에서 문서 가로 스크롤이 생깁니다')


def error_17(env, page, ctx):
    data = seed(env)
    url = f'**/api/projects/{data["target"]["id"]}/library'
    page.route(url, json_route(500, {}))
    open_pick(env, page, data)
    page.locator('.toast', has_text='담은 소스를 불러오지 못했어요').wait_for()
    for label in ['담기', '담김']:
        check(page.get_by_role('button', name=label, exact=True).count() == 0, f'목록을 못 받았는데 「{label}」이 보입니다')
    check(bulk(page).count() == 0 and unpicked_switch(page).count() == 0, '목록을 못 받았는데 담는 단추가 보입니다')
    check(page.get_by_role('link', name='편집으로 돌아가기').count() == 1, '목록을 못 받으면 편집으로 돌아갈 길이 없습니다')
    page.unroute(url)
    page.locator('.toast').get_by_role('button', name='다시 시도').click()
    row_button(page, '나비.mp4', '담기').click()
    row_button(page, '나비.mp4', '담김').wait_for()
    check(page.locator('.toast').count() == 0, '다시 받은 뒤에도 실패 알림이 남아 있습니다')
    page.route(f'{url}/*', json_route(409, {'used': True}))
    row_button(page, '나비.mp4', '담김').click()
    page.locator('.toast', has_text=USED_TITLE).wait_for()
    check(row_button(page, '나비.mp4', '담김').count() == 1, '빼기에 실패했는데 줄이 「담김」이 아닙니다')


def resize_18(env, page, ctx):
    data = seed(env)
    open_pick(env, page, data)
    row_button(page, '나비.mp4', '담기').wait_for()
    search = page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기')
    search.fill('mp4')
    radio(page, '올린 날', '7일').click()
    picker(page).click()
    page.set_viewport_size({'width': 390, 'height': 844})
    until(page, lambda: page.get_by_role('listbox').count() == 0, '폭을 바꿔도 펼친 목록이 남습니다')
    check(page.evaluate(NO_OVERFLOW_JS), '390으로 좁히면 문서 가로 스크롤이 생깁니다')
    check(search.input_value() == 'mp4' and radio(page, '올린 날', '7일').get_attribute('aria-checked') == 'true', '폭을 바꾸자 입력이나 거르기가 사라집니다')
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.wait_for_timeout(200)
    check(page.locator('.lib').evaluate('el => getComputedStyle(el).gridTemplateColumns.split(" ").length') == 3, '넓힌 뒤 세 칸이 아닙니다')
    check(data['target']['title'] in picker(page).inner_text(), '폭을 바꾸자 담을 프로젝트가 바뀝니다')


def shots(env, page, ctx):
    data = seed(env)
    add_by_api(env, data, '가을.mp4')
    for width, height in [(1440, 900), (1100, 800), (390, 844)]:
        def save(name, full=False):
            page.wait_for_timeout(400)
            page.screenshot(path=str(ctx['out'] / f'pick-{name}-{width}.png'), full_page=full or width == 390)

        open_pick(env, page, data, to=False, size=(width, height))
        save('no-to')
        open_pick(env, page, data, size=(width, height))
        save('sources')
        if picker(page).count():
            picker(page).click()
            save('picker')
            page.keyboard.press('Escape')
        else:
            save('picker')
        row(page, '나비.mp4').locator('.scene-tile .thumb').first.click()
        page.get_by_role('complementary', name='씬').locator('video').wait_for()
        if width == 390:
            page.get_by_role('complementary', name='씬').scroll_into_view_if_needed()
        save('detail')
        page.evaluate('() => window.scrollTo(0, 0)')
    shots_review(env, page, ctx, data)


def shots_review(env, page, ctx, data):
    def save(name):
        page.wait_for_timeout(400)
        page.screenshot(path=str(ctx['out'] / f'pick-{name}.png'))

    listbox = page.get_by_role('listbox', name='담을 프로젝트')
    for width, height in [(1440, 900), (1100, 800), (1025, 800), (390, 844), (360, 800)]:
        open_pick(env, page, data, size=(width, height))
        row_button(page, '나비.mp4', '담기').wait_for()
        page.locator('.lib-bar').evaluate('el => el.scrollIntoView({block: "start"})')
        save(f'bar-{width}')
        page.evaluate('() => window.scrollTo(0, 0)')
        picker(page).click()
        listbox.wait_for()
        save(f'list-{width}')
        page.keyboard.press('Escape')
        open_pick(env, page, data, view='scenes', size=(width, height))
        page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기').fill('나비')
        page.wait_for_timeout(800)
        page.locator('.scene-grid-wrap').evaluate('el => el.scrollIntoView({block: "nearest"})')
        save(f'grid-search-{width}')
    url = f'**/api/projects/{data["target"]["id"]}/library'
    page.route(url, lambda route: None if route.request.method == 'POST' else route.continue_())
    for width, height in [(1440, 900), (390, 844)]:
        for name, button in [('pending-row', lambda: row_button(page, '나비.mp4', '담기')), ('pending-bulk', lambda: bulk(page))]:
            open_pick(env, page, data, size=(width, height))
            row_button(page, '나비.mp4', '담기').wait_for()
            button().click()
            save(f'{name}-{width}')

    def save_bar(state):
        page.locator('.lib-bar').evaluate('el => el.scrollIntoView({block: "start"})')
        save(f'{state}-bar-{page.viewport_size["width"]}')

    fresh = seed(env)
    for size in [(390, 844), (360, 800), (1100, 800), (1440, 900)]:
        around_load(env, page, fresh, size, save_bar)


STATES = [
    ('library-pick', pick, ('scope',)), ('library-pick-filters', filters, ()), ('library-pick-remove', remove, ('toast', 'failed')),
    ('library-pick-exceptions', exceptions, ()), ('library-pick-loading', loading, ()), ('library-pick-focus', focus_14, ()),
    ('library-pick-keys', keys_15, ()), ('library-pick-narrow', narrow_16, ()), ('library-pick-error', error_17, ('toast', 'failed')),
    ('library-pick-resize', resize_18, ()), ('library-pick-pending', pending, ()), ('library-pick-list', list_position, ()),
    ('library-pick-shots', shots, ()),
]
