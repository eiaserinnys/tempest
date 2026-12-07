from probe_editor import doc as trailer_doc, open_editor, project as trailer_project, select_cut
from probe_invite import worker_window
from probe_shorts import open_shorts, wait_server
from probe_shorts_seed import Shorts
from probe_support import LONG_TITLE, check, check_inside_window, json_route

OPEN = '프로젝트 설정'
MISMATCH = '출력과 프레임이 맞지 않아 원본 프레임이 가끔 겹치거나 빠질 수 있어요'
IRREVERSIBLE = '바꾸면 지난 편집을 되돌릴 수 없어요. 위치는 가장 가까운 프레임으로 옮겨져요'
RELOADED = '편집 단위가 이미 바뀌어 새로 불러왔어요'
FAILED = '편집 단위를 바꾸지 못했어요'
EDIT_RATE = '**/api/projects/*/edit_rate'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
WIDE_JS = '() => [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5).slice(0, 4).map((el) => el.tagName + "." + el.className + " " + Math.round(el.getBoundingClientRect().right))'
ACTIVE_IN_JS = 'el => el.contains(document.activeElement)'
IS_ACTIVE_JS = 'el => el === document.activeElement'
RATE = {'50': {'num': 50, 'den': 1}, '60': {'num': 60, 'den': 1}, '59.94': {'num': 60000, 'den': 1001}}


def read(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')


def sequence(env, target):
    return read(env, target)['doc']['sequence']


def shorts_open(env, page, ctx, name):
    target = Shorts(env).project(ctx, name)
    open_shorts(env, page, target)
    return target


def open_dialog(page):
    opener = page.get_by_role('button', name=OPEN)
    opener.click()
    dialog = page.get_by_role('dialog', name=OPEN)
    dialog.wait_for()
    dialog.get_by_role('radiogroup', name='편집 단위').wait_for()
    return opener, dialog


def rate(dialog, name):
    return dialog.get_by_role('radio', name=name, exact=True)


def check_dialog_fits(page, dialog, what):
    check_inside_window(page, dialog, f'{what} 설정 창')
    wide = page.evaluate(WIDE_JS)
    check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 가로 넘침이 생깁니다 {wide}')
    check(dialog.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), f'{what}: 설정 창 안에서 가로로 넘칩니다')


def menu(env, page, ctx):
    target = shorts_open(env, page, ctx, '편집 단위 메뉴')
    opener, dialog = open_dialog(page)
    labels = [radio.inner_text().strip() for radio in dialog.get_by_role('radio').all()]
    check(labels == ['50', '59.94', '60'], f'편집 단위 라디오가 {labels}입니다')
    check(rate(dialog, '50').get_attribute('aria-checked') == 'true', '50/25 문서에서 50이 골라져 있지 않습니다')
    row = dialog.locator('.set-row', has_text='출력 fps').inner_text()
    check('25' in row, f'출력 fps 줄에 25가 없습니다: {row!r}')
    check(dialog.get_by_text(MISMATCH).count() == 0, '출력 25의 정수배인 50 옆에 정수배 아님 안내가 보입니다')
    check(dialog.get_by_text(IRREVERSIBLE).count() == 0, '값을 바꾸지 않았는데 되돌릴 수 없다는 안내가 보입니다')
    rate(dialog, '60').click()
    dialog.get_by_text(MISMATCH).wait_for()
    dialog.get_by_text(IRREVERSIBLE).wait_for()
    for name in ('취소', '바꾸기'):
        check(dialog.get_by_role('button', name=name).is_visible(), f'다른 값을 골랐는데 「{name}」 단추가 없습니다')
    rate(dialog, '59.94').click()
    dialog.get_by_text(MISMATCH).wait_for()
    rate(dialog, '50').click()
    page.wait_for_function('() => !document.body.innerText.includes("프레임이 가끔 겹치거나")')
    check_dialog_fits(page, dialog, f'숏츠 {ctx["width"]}')
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')

    trailer = trailer_project(env, ctx, '편집 단위 트레일러', cuts=1)
    if ctx['width'] == 1440:
        made = env.dev.call('POST', '/api/invites', {'name': '설정 단추 시험', 'project_ids': [trailer['id']], 'expires_days': 7})
        context, window = worker_window(env, page, made['url'])
        try:
            window.goto(f'{env.google.url}/p/{trailer["id"]}/edit')
            window.get_by_role('navigation', name='편집기').wait_for()
            check(window.get_by_role('button', name=OPEN).count() == 0, '작업자 창에 프로젝트 설정 단추가 보입니다')
        finally:
            context.close()

    open_editor(env, page, trailer)
    select_cut(page)
    before = trailer_doc(env, trailer)['cuts'][0]
    opener, dialog = open_dialog(page)
    check(rate(dialog, '59.94').get_attribute('aria-checked') == 'true', '59.94/59.94 문서에서 59.94가 골라져 있지 않습니다')
    check(dialog.get_by_text(MISMATCH).count() == 0, '출력과 같은 값 옆에 정수배 아님 안내가 보입니다')
    rate(dialog, '60').click()
    dialog.get_by_text(MISMATCH).wait_for()
    page.keyboard.press('Period')
    page.keyboard.press('Control+z')
    page.keyboard.press('Delete')
    page.wait_for_timeout(600)
    after = trailer_doc(env, trailer)['cuts']
    check(len(after) == 1 and after[0]['seq_in'] == before['seq_in'] and after[0]['rev'] == before['rev'], f'설정 창이 열린 동안 편집기 단축키가 컷을 바꿨습니다: {after}')
    check_dialog_fits(page, dialog, f'트레일러 {ctx["width"]}')

def change(env, page, ctx):
    s = Shorts(env)
    target = shorts_open(env, page, ctx, '편집 단위 바꾸기')
    old = {cut['id']: cut['seq_in'] for cut in s.doc(target)['doc']['cuts']}
    check(sorted(old.values())[1] > 0, f'시험 자료의 둘째 컷이 0에서 시작합니다: {old}')
    page.locator('.cut-row').nth(1).click()
    page.wait_for_function('() => document.querySelector(".tc").textContent !== "0:00.00"')
    version = s.doc(target)['version']
    opener, dialog = open_dialog(page)
    rate(dialog, '60').click()
    dialog.get_by_role('button', name='바꾸기').click()
    dialog.wait_for(state='detached')
    done = s.doc(target)
    check(done['doc']['sequence']['fps'] == RATE['60'] and done['doc']['sequence']['out_fps'] == {'num': 25, 'den': 1}, f'바꾼 뒤 문서의 단위가 다릅니다: {done["doc"]["sequence"]}')
    check(done['version'] == version + 1, f'판이 {version}에서 {done["version"]}이 됐습니다')
    moved = {cut['id']: cut['seq_in'] for cut in done['doc']['cuts']}
    check(moved == {key: round(value * 1.2) for key, value in old.items()}, f'컷 시작이 옛 값 x 1.2가 아닙니다: {old} -> {moved}')
    page.wait_for_function('() => document.querySelector(".tc").textContent === "0:00.00"')
    history = env.dev.call('GET', f'/api/projects/{target["id"]}/history?limit=200')['batches']
    check(history and not any(batch['undoable'] for batch in history), f'바꾼 뒤 되돌릴 수 있는 이력이 남았습니다: {history}')
    page.keyboard.press('Control+z')
    page.wait_for_timeout(600)
    again = s.doc(target)
    check(again['version'] == done['version'] and again['doc']['sequence']['fps'] == RATE['60'], '바꾼 뒤 Ctrl+Z가 문서를 바꿨습니다')
    check(opener.evaluate(IS_ACTIVE_JS), '바꾼 뒤 초점이 설정 단추로 돌아오지 않았습니다')


def cancel(env, page, ctx):
    s = Shorts(env)
    target = shorts_open(env, page, ctx, '편집 단위 취소')
    before = s.doc(target)
    for how in ('취소', 'Esc', '바깥'):
        opener, dialog = open_dialog(page)
        rate(dialog, '60').click()
        dialog.get_by_text(IRREVERSIBLE).wait_for()
        if how == '취소':
            dialog.get_by_role('button', name='취소').click()
        elif how == 'Esc':
            page.keyboard.press('Escape')
        else:
            page.mouse.click(4, 4)
        dialog.wait_for(state='detached')
        check(opener.evaluate(IS_ACTIVE_JS), f'{how}로 닫은 뒤 초점이 설정 단추로 돌아오지 않았습니다')
        page.wait_for_timeout(200)
        now = s.doc(target)
        check(now['version'] == before['version'] and now['doc']['sequence'] == before['doc']['sequence'], f'{how}가 문서나 판을 바꿨습니다')
        opener, dialog = open_dialog(page)
        check(rate(dialog, '50').get_attribute('aria-checked') == 'true', f'{how} 뒤 다시 열었더니 고른 값이 남아 있습니다')
        page.keyboard.press('Escape')
        dialog.wait_for(state='detached')
    check(page.evaluate(NO_OVERFLOW_JS), f'가로 넘침이 생깁니다 {page.evaluate(WIDE_JS)}')


def failure(env, page, ctx):
    s = Shorts(env)
    target = shorts_open(env, page, ctx, '편집 단위 오류')
    version = s.doc(target)['version']
    opener, dialog = open_dialog(page)
    rate(dialog, '60').click()
    page.route(EDIT_RATE, json_route(500, {'error': 'boom'}))
    dialog.get_by_role('button', name='바꾸기').click()
    alert = dialog.get_by_role('alert').filter(has_text=FAILED)
    alert.wait_for()
    check(dialog.is_visible() and rate(dialog, '60').get_attribute('aria-checked') == 'true', '오류 뒤 설정 창이나 고른 값이 사라졌습니다')
    check(dialog.get_by_role('button', name='바꾸기').is_enabled(), '오류 뒤 바꾸기를 다시 누를 수 없습니다')
    check(s.doc(target)['version'] == version, '실패한 요청이 판을 올렸습니다')
    check_dialog_fits(page, dialog, '오류 상태')
    page.unroute(EDIT_RATE)
    dialog.get_by_role('button', name='바꾸기').click()
    dialog.wait_for(state='detached')
    check(sequence(env, target)['fps'] == RATE['60'], '다시 시도가 문서를 바꾸지 못했습니다')


def reloaded(env, page, ctx):
    s = Shorts(env)
    target = shorts_open(env, page, ctx, '편집 단위 새로 불러오기')
    opener, dialog = open_dialog(page)
    rate(dialog, '60').click()
    env.dev.call('POST', f'/api/projects/{target["id"]}/edit_rate', {'fps': 59.94, 'base_version': s.doc(target)['version']})
    dialog.get_by_role('button', name='바꾸기').click()
    dialog.get_by_text(RELOADED).wait_for()
    check(rate(dialog, '59.94').get_attribute('aria-checked') == 'true', '새로 불러온 뒤 현재 값이 골라져 있지 않습니다')
    check(dialog.get_by_role('button', name='바꾸기').count() == 0, '바꿀 값이 없는데 바꾸기 단추가 남아 있습니다')
    check(s.doc(target)['doc']['sequence']['fps'] == RATE['59.94'], '409가 문서를 다시 바꿨습니다')
    check_dialog_fits(page, dialog, '새로 불러온 상태')


def focus(env, page, ctx):
    target = shorts_open(env, page, ctx, '편집 단위 초점')
    opener, dialog = open_dialog(page)
    check(dialog.evaluate(ACTIVE_IN_JS), '설정 창을 열었는데 초점이 창 안에 없습니다')
    active = page.evaluate('() => [document.activeElement.getAttribute("role"), document.activeElement.getAttribute("aria-checked")]')
    check(active == ['radio', 'true'], f'열었을 때 첫 초점이 지금 값의 라디오가 아닙니다: {active}')
    dialog.get_by_role('button', name='닫기').click()
    dialog.wait_for(state='detached')
    check(opener.evaluate(IS_ACTIVE_JS), '닫은 뒤 초점이 설정 단추로 돌아오지 않았습니다')
    opener.press('Enter')
    dialog.wait_for()
    check(dialog.evaluate(ACTIVE_IN_JS), '키보드로 연 설정 창의 초점이 창 안에 없습니다')
    page.wait_for_function('() => document.activeElement.getAttribute("aria-checked") === "true"')
    for key in ('ArrowRight', 'ArrowRight', 'Tab', 'Tab', 'Enter'):
        page.keyboard.press(key)
    dialog.wait_for(state='detached')
    check(opener.evaluate(IS_ACTIVE_JS), '키보드로 바꾼 뒤 초점이 설정 단추로 돌아오지 않았습니다')
    wait_server(lambda: sequence(env, target)['fps'], RATE['60'], '키보드로 바꾼 편집 단위')


def keys(env, page, ctx):
    target = shorts_open(env, page, ctx, '편집 단위 키보드')
    opener, dialog = open_dialog(page)
    rate(dialog, '60').click()
    dialog.get_by_text(IRREVERSIBLE).wait_for()
    seen = []
    for key in ('Tab', 'Tab', 'Shift+Tab', 'Shift+Tab'):
        page.keyboard.press(key)
        inside = dialog.evaluate(ACTIVE_IN_JS)
        name = page.evaluate('() => document.activeElement.getAttribute("aria-label") || document.activeElement.textContent.trim()')
        visible = page.evaluate('() => !!document.activeElement.getClientRects().length')
        check(inside and visible, f'{key} 뒤 초점이 창 밖이거나 보이지 않는 요소({name!r})에 있습니다')
        seen.append(name)
    check(seen == ['취소', '바꾸기', '취소', '60'], f'Tab 순서가 화면 읽는 순서(60, 취소, 바꾸기)가 아닙니다: {seen}')
    page.keyboard.press('Tab')
    page.keyboard.press('Tab')
    page.keyboard.press('Tab')
    check(page.evaluate('() => !document.activeElement.closest(".ptop, .ed")'), '창 밖 Tab이 뒤 화면의 요소로 들어갔습니다')
    first_radio = dialog.get_by_role('radio').first
    first_radio.focus()
    page.keyboard.press('ArrowRight')
    check(rate(dialog, '59.94').get_attribute('aria-checked') == 'true' and rate(dialog, '59.94').evaluate(IS_ACTIVE_JS), '오른쪽 화살표가 다음 값을 고르지 않습니다')
    before = read(env, target)
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')
    check(page.get_by_role('dialog').count() == 0, 'Esc 뒤 대화상자가 남아 있습니다')
    check(page.url.endswith('/edit'), 'Esc가 화면을 옮겼습니다')
    after = read(env, target)
    check(after['version'] == before['version'] and after['doc'] == before['doc'], 'Esc가 문서를 바꿨습니다')


def narrow(env, page, ctx):
    target = Shorts(env).project(ctx, LONG_TITLE)
    open_shorts(env, page, target)
    opener = page.get_by_role('button', name=OPEN)
    box = opener.bounding_box()
    check(box and box['x'] >= 0 and box['x'] + box['width'] <= ctx['width'] + 0.5, f'설정 단추가 창 밖입니다: {box}')
    hit = opener.evaluate('el => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); }')
    check(hit, '설정 단추가 다른 요소에 덮여 눌리지 않습니다')
    check(page.locator('.ptop').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), '머리 줄이 가로로 넘칩니다')

    def lowered(route):
        response = route.fetch()
        body = response.json()
        body['doc']['sequence']['fps'] = {'num': 24000, 'den': 1001}
        route.fulfill(response=response, json=body)

    page.route('**/api/projects/*/doc', lowered)
    opener, dialog = open_dialog(page)
    labels = [radio.inner_text().strip() for radio in dialog.get_by_role('radio').all()]
    check(labels == ['23.98', '50', '59.94', '60'], f'목록 밖 현재 값이 함께 보이지 않습니다: {labels}')
    check(rate(dialog, '23.98').get_attribute('aria-checked') == 'true', '목록 밖 현재 값이 골라져 있지 않습니다')
    rate(dialog, '60').click()
    page.route(EDIT_RATE, json_route(500, {'error': 'boom'}))
    dialog.get_by_role('button', name='바꾸기').click()
    dialog.get_by_role('alert').filter(has_text=FAILED).wait_for()
    dialog.get_by_text(MISMATCH).wait_for()
    check_dialog_fits(page, dialog, f'가장 많은 글 {ctx["width"]}')
    for radio in dialog.get_by_role('radio').all():
        check(radio.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), f'「{radio.inner_text()}」 글자가 잘립니다')
    for button in dialog.get_by_role('button').all():
        check_inside_window(page, button, f'「{button.inner_text()}」 단추')


def resize(env, page, ctx):
    target = shorts_open(env, page, ctx, '편집 단위 창 크기')
    opener, dialog = open_dialog(page)
    rate(dialog, '60').click()
    dialog.get_by_text(IRREVERSIBLE).wait_for()
    for width, height in ((360, 740), (1440, 900), (1100, 800)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(200)
        check(dialog.is_visible(), f'{width}x{height}: 창 크기를 바꾸자 설정 창이 닫혔습니다')
        check(rate(dialog, '60').get_attribute('aria-checked') == 'true', f'{width}x{height}: 창 크기를 바꾸자 고른 값이 바뀌었습니다')
        check_dialog_fits(page, dialog, f'{width}x{height}')
        box = dialog.bounding_box()
        center = box['x'] + box['width'] / 2
        check(abs(center - width / 2) <= 1, f'{width}x{height}: 설정 창이 가운데에 없습니다({center:.0f})')
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')


def loading(env, page, ctx):
    shorts_open(env, page, ctx, '편집 단위 불러오기')
    page.route('**/api/projects/*/doc', lambda route: None)
    page.get_by_role('button', name=OPEN).click()
    dialog = page.get_by_role('dialog', name=OPEN)
    dialog.wait_for()
    dialog.locator('.skeleton').first.wait_for()
    check(dialog.get_by_role('radiogroup').count() == 0, '불러오는 동안 라디오가 먼저 보입니다')
    check_dialog_fits(page, dialog, '불러오는 중')
    page.unroute('**/api/projects/*/doc')
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')
    page.route('**/api/projects/*/doc', json_route(500, {}))
    page.get_by_role('button', name=OPEN).click()
    dialog.wait_for()
    retry = dialog.get_by_role('button', name='다시 시도')
    retry.wait_for()
    check_dialog_fits(page, dialog, '불러오기 실패')
    page.unroute('**/api/projects/*/doc')
    retry.click()
    dialog.get_by_role('radiogroup', name='편집 단위').wait_for()


STATES = [
    ('edit-rate-menu', menu, [1440, 1100, 360], ('modal',)),
    ('edit-rate-change', change, [1440], ('modal',)),
    ('edit-rate-cancel', cancel, [1440, 360], ('modal',)),
    ('edit-rate-error', failure, [1440], ('modal', 'failed')),
    ('edit-rate-reload', reloaded, [1440], ('modal', 'conflict')),
    ('edit-rate-focus', focus, [1440], ('modal',)),
    ('edit-rate-keys', keys, [1440], ('modal',)),
    ('edit-rate-narrow', narrow, [360], ('modal', 'failed')),
    ('edit-rate-resize', resize, [1440], ('modal',)),
    ('edit-rate-loading', loading, [1440, 360], ('modal', 'failed')),
]
