import time

from probe_invite import invite, worker_window
from probe_support import MIB, check, json_route

GAON, NARAE = '가온', '나래'
LONG_NAME = '외주 모션 그래픽 담당 김서하와 그 팀원 모두에게 보내는 아주 긴 받는 사람 이름_motion_graphics_partner_team'
FILE_INPUT = 'input[type=file]:not([webkitdirectory])'
NO_OVERFLOW = '() => document.documentElement.scrollWidth <= innerWidth'
GROUPS_JS = '''() => Object.fromEntries([...document.querySelectorAll('.up-group')].map(group => [group.getAttribute('aria-label'), {
  count: group.querySelector('.section-label').textContent,
  rows: [...group.querySelectorAll('.up-row')].map(row => [row.querySelector('.name').textContent, (row.querySelector('.person .ell') || {}).textContent || null])}]))'''
LIBRARY_NAMES_JS = '''() => Object.fromEntries([...document.querySelectorAll('.src-row')].map(row => [row.querySelector('.src-name').textContent, row.querySelector('.person .ell').textContent]))'''


def team(env, ctx, first=GAON, second=NARAE):
    target = env.dev.project(f'팀 올리기 {ctx["width"]} {time.time_ns()}', 'trailer', f'팀 올리기 시험 {ctx["width"]}')
    return target, invite(env, target, first), invite(env, target, second)


def open_project(page, server, target):
    page.set_default_timeout(15000)
    page.goto(f'{server.url}/p/{target["id"]}')
    page.locator('.up-drop').wait_for()


def send(env, page, window, server, target, *names):
    window.goto(f'{server.url}/p/{target["id"]}')
    window.locator('.up-drop').wait_for()
    window.locator(FILE_INPUT).set_input_files([str(env.dev.write_file(name, MIB)[0]) for name in names])
    for name in names:
        window.locator('.up-row', has_text=name).locator('.badge.ok').wait_for(timeout=30000)


def worker_sends(env, page, made, target, *names):
    context, window = worker_window(env, page, made['url'])
    try:
        window.set_default_timeout(15000)
        send(env, page, window, env.google, target, *names)
    finally:
        context.close()


def groups(page):
    return page.evaluate(GROUPS_JS)


def library_names(env, page, target):
    page.goto(f'{env.dev.url}/library?scope={target["category_id"]}')
    page.locator('.src-row .person').first.wait_for()
    env.seed.worker.drain()
    page.reload()
    page.locator('.src-row .person').first.wait_for()
    return page.evaluate(LIBRARY_NAMES_JS)


def uploader_names(env, page, ctx):
    target, first, second = team(env, ctx)
    stamp = time.time_ns()
    a, b = f'가온_촬영_{stamp}.mp4', f'나래_촬영_{stamp}.mp4'
    worker_sends(env, page, first, target, a)
    worker_sends(env, page, second, target, b)
    page.route('**/api/people', json_route(200, []))
    check(library_names(env, page, target).get(a) == '작업자', '이름을 모르는 파일이 「작업자」로 보이지 않습니다')
    page.unroute('**/api/people')
    names = library_names(env, page, target)
    check(names.get(a) == GAON and names.get(b) == NARAE, f'라이브러리의 올린 사람이 초대 이름이 아닙니다: {names}')
    check(names[a] != names[b], f'두 초대의 올린 사람 이름이 같습니다: {names}')
    env.dev.call('DELETE', f'/api/invites/{first["id"]}', {})
    check(library_names(env, page, target).get(a) == GAON, '끝난 초대로 올린 파일의 이름이 사라졌습니다')


def upload_mine(env, page, ctx):
    target, first, second = team(env, ctx)
    stamp = time.time_ns()
    mine, a1, a2, b1 = f'감독_{stamp}.mp4', f'가온_하나_{stamp}.mp4', f'가온_둘_{stamp}.mp4', f'나래_하나_{stamp}.mp4'
    context, window = worker_window(env, page, first['url'])
    try:
        window.set_default_timeout(15000)
        send(env, page, window, env.google, target, a1, a2)
        context2, other = worker_window(env, page, second['url'])
        try:
            other.set_default_timeout(15000)
            send(env, page, other, env.google, target, b1)
        finally:
            context2.close()
        window.reload()
        window.locator('.up-row .name').first.wait_for()
        seen = groups(window)
        check(list(seen) == ['내가 올린 파일'], f'작업자 화면의 묶음이 「내가 올린 파일」 하나가 아닙니다: {list(seen)}')
        check(seen['내가 올린 파일']['count'] == '내가 올린 파일 2' and sorted(r[0] for r in seen['내가 올린 파일']['rows']) == sorted([a1, a2]),
              f'작업자 창의 「내가 올린 파일」이 제 것만이 아닙니다: {seen}')
        window.screenshot(path=str(ctx['out'] / f'upload-mine-worker-{ctx["width"]}.png'), full_page=True)
    finally:
        context.close()
    open_project(page, env.dev, target)
    page.locator('.up-group', has_text='팀원이 올린 파일').wait_for()
    page.locator(FILE_INPUT).set_input_files(str(env.dev.write_file(mine, MIB)[0]))
    page.locator('.up-row', has_text=mine).locator('.badge.ok').wait_for(timeout=30000)
    page.reload()
    page.locator('.up-row', has_text=mine).wait_for()
    seen = groups(page)
    check(list(seen) == ['내가 올린 파일', '팀원이 올린 파일'], f'디렉터 화면의 묶음이 둘이 아닙니다: {list(seen)}')
    check(seen['내가 올린 파일']['count'] == '내가 올린 파일 1' and [r[0] for r in seen['내가 올린 파일']['rows']] == [mine], f'디렉터의 「내가 올린」이 제 것만이 아닙니다: {seen}')
    team_rows = dict(seen['팀원이 올린 파일']['rows'])
    check(seen['팀원이 올린 파일']['count'] == '팀원이 올린 파일 3' and team_rows == {a1: GAON, a2: GAON, b1: NARAE}, f'「팀원이 올린」의 수나 올린 사람이 맞지 않습니다: {seen}')
    check(page.evaluate(NO_OVERFLOW), '올리기 화면에 가로 넘침이 있습니다')


def team_empty(env, page, ctx):
    target, _, _ = team(env, ctx)
    open_project(page, env.dev, target)
    page.locator('.up-group', has_text='팀원이 올린 파일').wait_for()
    seen = groups(page)
    check(list(seen) == ['내가 올린 파일', '팀원이 올린 파일'] and seen['팀원이 올린 파일']['count'] == '팀원이 올린 파일 0' and seen['팀원이 올린 파일']['rows'] == [],
          f'팀원 파일이 없을 때 「팀원이 올린」 빈 묶음이 보이지 않습니다: {seen}')
    check(page.get_by_text('아직 올린 파일이 없어요').count() == 1, '내 묶음의 빈 안내가 없습니다')


def long_names(env, page, ctx):
    target, first, _ = team(env, ctx, LONG_NAME)
    file = f'긴 이름 시험_{time.time_ns()}.mp4'
    worker_sends(env, page, first, target, file)
    open_project(page, env.dev, target)
    page.locator('.up-group', has_text='팀원이 올린 파일').locator('.up-row', has_text=file).wait_for()
    check(page.evaluate(NO_OVERFLOW), f'{ctx["width"]}px에서 긴 올린 사람 이름 때문에 가로 넘침이 생깁니다')
    person = page.locator('.up-group .person').first
    box, text = person.bounding_box(), person.locator('.ell')
    check(box['x'] >= 0 and box['x'] + box['width'] <= page.viewport_size['width'], f'올린 사람 이름이 창 밖으로 나갑니다: {box}')
    check(text.evaluate('el => el.scrollWidth > el.clientWidth'), '긴 올린 사람 이름이 말줄임으로 줄지 않았습니다')


def people_error(env, page, ctx):
    target, first, _ = team(env, ctx)
    file = f'이름 실패_{time.time_ns()}.mp4'
    worker_sends(env, page, first, target, file)
    page.route('**/api/people', json_route(500, {'error': 'boom'}))
    open_project(page, env.dev, target)
    page.locator('.up-group', has_text='팀원이 올린 파일').locator('.up-row', has_text=file).wait_for()
    check(dict(groups(page)['팀원이 올린 파일']['rows']) == {file: '작업자'}, '이름 목록을 못 받았는데 「작업자」로 보이지 않습니다')
    check(page.locator('.up-drop').is_visible(), '이름 목록을 못 받자 올리기 화면이 열리지 않습니다')
    page.unroute('**/api/people')


def resize(env, page, ctx):
    target, first, _ = team(env, ctx)
    file = f'폭 바꾸기_{time.time_ns()}.mp4'
    worker_sends(env, page, first, target, file)
    open_project(page, env.dev, target)
    row = page.locator('.up-group', has_text='팀원이 올린 파일').locator('.up-row', has_text=file)
    row.wait_for()
    page.set_viewport_size({'width': 390, 'height': 900})
    page.wait_for_function('() => getComputedStyle(document.querySelector(".up-row")).gridTemplateColumns.split(" ").length <= 3')
    check(page.evaluate(NO_OVERFLOW) and row.locator('.person').is_visible(), '좁은 폭에서 올린 사람 줄이 깨졌습니다')
    page.set_viewport_size({'width': ctx['width'], 'height': 900})
    page.wait_for_function('() => getComputedStyle(document.querySelector(".up-row")).gridTemplateColumns.split(" ").length > 3')
    check(page.evaluate(NO_OVERFLOW) and dict(groups(page)['팀원이 올린 파일']['rows']) == {file: GAON}, '넓은 폭으로 돌아오자 묶음이 다시 서지 않습니다')


STATES = [('upload-mine', upload_mine, ()), ('uploader-names', uploader_names, ()), ('upload-team-empty', team_empty, ()),
          ('upload-people-long', long_names, ()), ('upload-people-error', people_error, ('failed',)), ('upload-people-resize', resize, ())]
