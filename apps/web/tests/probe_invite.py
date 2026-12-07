import time
from datetime import datetime, timedelta

from probe_final import start as start_render
from probe_shorts_seed import Shorts, claim_for, finish_render, render_fixture
from probe_support import LINES_JS, LONG_TITLE, check, check_toast_clear, near

REGION = '팀원 올리기 링크'
LONG_NAME = '외주 모션 그래픽 담당 김서하와 그 팀원 모두에게 보내는 아주 긴 받는 사람 이름_motion_graphics_partner_team'


def day_after(days):
    target = datetime.now() + timedelta(days=days)
    return f'{target.month}월 {target.day}일까지'


def focused(locator):
    return locator.evaluate('el => el === document.activeElement')


def project(env, ctx, title='링크', category=None):
    return env.dev.project(f'{title} {ctx["width"]} {time.time_ns()}', 'longform', category or f'링크 시험 {ctx["width"]}')


def invite(env, target, name, days=30):
    return env.dev.call('POST', '/api/invites', {'name': name, 'project_ids': [target['id']], 'expires_days': days})


def open_upload(env, page, target):
    page.set_default_timeout(10000)
    page.goto(f'{env.dev.url}/p/{target["id"]}')
    section = page.get_by_role('region', name=REGION)
    section.wait_for()
    return section


def parts(section):
    return (section.get_by_role('textbox', name='받는 사람'), section.get_by_role('button', name='링크 만들기'),
            section.locator('.invite-row'))


def worker_window(env, page, url):
    context = page.context.browser.new_context(viewport=page.viewport_size, locale='ko-KR', reduced_motion='reduce')
    window = context.new_page()
    window.set_default_timeout(10000)
    window.goto(f'{env.google.url}/u/{url.rsplit("/u/", 1)[1]}')
    return context, window


def create(env, page, ctx):
    target = project(env, ctx)
    other = project(env, ctx, '맡기지 않은')
    section = open_upload(env, page, target)
    name, make, rows = parts(section)
    check(section.get_by_role('checkbox', name=target['title']).get_attribute('aria-checked') == 'true', '지금 프로젝트가 체크되어 있지 않습니다')
    check(section.get_by_role('checkbox', name=other['title']).get_attribute('aria-checked') == 'false', '다른 프로젝트가 체크되어 있습니다')
    check(section.get_by_role('radio', name='30일').get_attribute('aria-checked') == 'true', '기본 기한이 30일이 아닙니다')
    invite(env, target, '먼저 만든 사람')
    page.reload()
    rows.filter(has_text='먼저 만든 사람').wait_for()
    person = f'외주 촬영 {ctx["width"]}'
    name.fill(person)
    section.get_by_role('radio', name='7일').click()
    make.click()
    top = rows.first
    top.get_by_text(person).wait_for()
    check(rows.count() == 2, f'목록 줄이 {rows.count()}개입니다')
    check(top.get_by_text(day_after(7)).count() == 1, f'맨 위 줄에 {day_after(7)}가 없습니다: {top.inner_text()}')
    check(top.get_by_text('프로젝트 1개').count() == 1, '프로젝트 수가 없습니다')
    url = top.locator('.selectable', has_text='/u/').inner_text()
    check(url.startswith(f'{env.dev.url}/u/'), f'주소 칸이 초대 주소가 아닙니다: {url}')
    page.reload()
    top.get_by_text(person).wait_for()
    page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=env.dev.url)
    top.get_by_role('button', name='링크 복사').click()
    top.get_by_role('button', name='복사했어요').wait_for()
    check(page.evaluate('() => navigator.clipboard.readText()') == url, '복사한 글이 주소와 다릅니다')

    context, window = worker_window(env, page, url)
    try:
        cards = window.locator('.pcard')
        cards.locator('.pcard-link').first.wait_for()
        check(cards.count() == 1 and cards.filter(has_text=target['title']).count() == 1, f'작업자 목록에 맡긴 프로젝트만 있지 않습니다: {cards.all_inner_texts()}')
        cards.first.locator('.pcard-link').click()
        window.wait_for_url(f'**/p/{target["id"]}')
        window.locator('.path .crumb', has_text=target['title']).wait_for()
        window.get_by_text('아직 올린 파일이 없어요').wait_for()
        check(window.locator('.up-drop').is_visible(), '작업자 올리기 화면에 끌어 놓는 곳이 없습니다')
        check(window.get_by_role('region', name=REGION).count() == 0, '작업자에게 링크 구역이 보입니다')
    finally:
        context.close()


def revoke(env, page, ctx):
    target = project(env, ctx)
    made = invite(env, target, '끊을 사람')
    invite(env, target, '남을 사람')
    section = open_upload(env, page, target)
    rows = section.locator('.invite-row')
    row = rows.filter(has_text='끊을 사람')
    row.wait_for()
    context, window = worker_window(env, page, made['url'])
    try:
        window.locator('.pcard', has_text=target['title']).wait_for()
        row.get_by_role('button', name='끊기').click()
        dialog = page.get_by_role('alertdialog', name='링크 끊기')
        dialog.wait_for()
        check(rows.count() == 2, '확인 전에 줄이 사라졌습니다')
        dialog.get_by_role('button', name='끊기').click()
        row.wait_for(state='detached')
        check(rows.count() == 1 and rows.filter(has_text='남을 사람').count() == 1, '다른 줄이 남아 있지 않습니다')
        ended = [i['ended'] for i in env.dev.call('GET', '/api/invites') if i['id'] == made['id']]
        check(ended == [True], f'서버에서 초대가 끝나지 않았습니다: {ended}')
        window.reload()
        window.get_by_role('heading', name='초대 링크가 끝났어요').wait_for()
        check(window.get_by_text(target['title']).count() == 0, '끊긴 작업자에게 프로젝트가 보입니다')
    finally:
        context.close()


def empty_name(env, page, ctx):
    name, make, _ = parts(open_upload(env, page, project(env, ctx)))
    check(make.is_disabled(), '이름이 비었는데 「링크 만들기」가 눌립니다')
    name.fill('   ')
    check(make.is_disabled(), '빈칸뿐인 이름인데 「링크 만들기」가 눌립니다')
    name.fill('팀원')
    check(make.is_enabled(), '이름을 적었는데 「링크 만들기」가 비활성입니다')
    name.fill('')
    check(make.is_disabled(), '이름을 지웠는데 「링크 만들기」가 눌립니다')


def focus(env, page, ctx):
    target = project(env, ctx)
    section = open_upload(env, page, target)
    name, make, rows = parts(section)
    name.fill('초점 확인')
    name.focus()
    check_box = section.get_by_role('checkbox', name=target['title'])
    for _ in range(section.get_by_role('checkbox').count()):
        page.keyboard.press('Tab')
        if focused(check_box):
            break
    check(focused(check_box), 'Tab이 이름 칸 다음에 프로젝트 목록으로 가지 않습니다')
    while check_box.evaluate('el => document.activeElement.getAttribute("role") === "checkbox"'):
        page.keyboard.press('Tab')
    check(focused(section.get_by_role('radio', name='30일')), 'Tab이 목록 다음에 고른 기한으로 가지 않습니다')
    page.keyboard.press('Tab')
    check(focused(make), 'Tab이 기한 다음에 「링크 만들기」로 가지 않습니다')
    name.press('Enter')
    top = rows.first
    top.get_by_text('초점 확인').wait_for()
    copy = top.get_by_role('button', name='링크 복사')
    page.wait_for_function('() => document.activeElement?.innerText.trim() === "링크 복사"')
    check(focused(copy), '만든 뒤 초점이 새 줄의 「링크 복사」가 아닙니다')
    check(name.input_value() == '', '만든 뒤 이름이 남아 있습니다')
    page.keyboard.press('Tab')
    opener = top.get_by_role('button', name='끊기')
    check(focused(opener), '「링크 복사」 다음 Tab이 「끊기」가 아닙니다')
    page.keyboard.press('Enter')
    dialog = page.get_by_role('alertdialog', name='링크 끊기')
    cancel = dialog.get_by_role('button', name='취소')
    check(focused(cancel), '확인 창의 첫 초점이 「취소」가 아닙니다')
    page.keyboard.press('Escape')
    check(dialog.count() == 0 and focused(opener), 'Esc 뒤 창이 닫히고 「끊기」로 돌아오지 않습니다')
    page.keyboard.press('Enter')
    page.keyboard.press('Enter')
    check(dialog.count() == 0 and focused(opener) and rows.count() == 1, '「취소」 뒤 줄이 남고 「끊기」로 돌아오지 않습니다')
    opener.click()
    page.locator('.ptitle').click()
    check(dialog.count() == 0, '바깥을 눌러도 확인 창이 닫히지 않습니다')
    opener.click()
    page.keyboard.press('Tab')
    page.keyboard.press('Enter')
    top.wait_for(state='detached')
    page.wait_for_function('() => document.activeElement?.getAttribute("aria-label") === "받는 사람"')


def narrow(env, page, ctx):
    category = f'좁은 링크 {ctx["width"]}'
    target = project(env, ctx, '좁은', category)
    other = project(env, ctx, LONG_TITLE, category)
    env.dev.call('POST', '/api/invites', {'name': LONG_NAME, 'project_ids': [target['id'], other['id']], 'expires_days': 90})
    section = open_upload(env, page, target)
    row = section.locator('.invite-row').first
    row.get_by_text('프로젝트 2개').wait_for()
    spill = section.evaluate('el => [el, ...el.querySelectorAll("*")].filter(e => getComputedStyle(e).position !== "fixed" && e.getBoundingClientRect().right > Math.min(innerWidth, el.getBoundingClientRect().right) + 1).map(e => e.className)')
    check(not spill, f'좁은 폭에서 링크 구역이 가로로 넘칩니다: {spill}')
    check(row.locator('.invite-name').bounding_box()['width'] > 100, '긴 이름 칸이 줄어 보이지 않습니다')
    check(row.locator('.meta', has_text='까지').evaluate(LINES_JS) == 1, '프로젝트 수와 기한이 한 줄이 아닙니다')
    width = page.viewport_size['width']
    for button in section.locator('button').all():
        box = button.bounding_box()
        check(box['x'] >= 0 and box['x'] + box['width'] <= width, f'단추가 화면 밖으로 나갑니다: {box}')
    lefts = [section.locator(s).first.bounding_box()['x'] for s in ('.section-label', '.invite-name', '.invite-row .input')]
    check(max(lefts) - min(lefts) <= 1, f'왼쪽 시작선이 다릅니다: {lefts}')
    row.get_by_role('button', name='끊기').click()
    box = page.get_by_role('alertdialog', name='링크 끊기').bounding_box()
    check(box['x'] >= lefts[0] - 1 and box['x'] + box['width'] <= width, f'확인 창이 구역 왼쪽 시작선이나 화면 밖으로 나갑니다: {box}')
    page.screenshot(path=str(ctx['out'] / f'invite-confirm-{width}-{ctx["theme"]}.png'), full_page=True)
    page.keyboard.press('Escape')


def error(env, page, ctx):
    target = project(env, ctx)
    invite(env, target, '이미 있는 사람')
    width = ctx['width']
    held = []
    page.route('**/api/invites', lambda route: held.append(route))
    section = open_upload(env, page, target)
    name, make, rows = parts(section)
    section.locator('.skeleton').first.wait_for()
    section.screenshot(path=str(ctx['out'] / f'invite-loading-{width}-{ctx["theme"]}.png'))
    for route in held:
        route.fulfill(status=500, content_type='application/json', body='{}')
    failure = section.get_by_role('alert')
    failure.get_by_text('올리기 링크 목록을 불러오지 못했어요').wait_for()
    section.screenshot(path=str(ctx['out'] / f'invite-list-failed-{width}-{ctx["theme"]}.png'))
    page.unroute('**/api/invites')
    failure.get_by_role('button', name='다시 시도').click()
    rows.filter(has_text='이미 있는 사람').wait_for()

    def fail(method):
        return lambda route: route.fulfill(status=500, content_type='application/json', body='{}') if route.request.method == method else route.continue_()

    page.route('**/api/invites', fail('POST'))
    name.fill('실패할 사람')
    make.click()
    page.get_by_text('링크를 만들지 못했어요').wait_for()
    check(name.input_value() == '실패할 사람' and make.is_enabled() and rows.count() == 1, '만들기에 실패한 뒤 다시 누를 수 없습니다')
    check_toast_clear(page, ['.ptop', '.invite-form .btn.primary'], '만들기 실패')
    page.screenshot(path=str(ctx['out'] / f'invite-create-failed-{width}-{ctx["theme"]}.png'))
    page.locator('.toast').get_by_role('button', name='알림 닫기').click()
    page.route('**/api/invites/*', fail('DELETE'))
    rows.first.get_by_role('button', name='끊기').click()
    page.get_by_role('alertdialog', name='링크 끊기').get_by_role('button', name='끊기').click()
    page.get_by_text('링크를 끊지 못했어요').wait_for()
    check(rows.count() == 1, '끊기에 실패했는데 줄이 사라졌습니다')


def resize(env, page, ctx):
    target = project(env, ctx)
    invite(env, target, '폭 바꾸기')
    section = open_upload(env, page, target)
    name, _, rows = parts(section)
    name.fill('쓰다 만 이름')
    rows.first.get_by_role('button', name='끊기').click()
    dialog = page.get_by_role('alertdialog', name='링크 끊기')
    for width in (360, 1440):
        page.set_viewport_size({'width': width, 'height': 1000})
        page.wait_for_timeout(200)
        box = dialog.bounding_box()
        opener = rows.first.locator('button[aria-haspopup=dialog]').bounding_box()
        check(box['x'] >= 0 and box['x'] + box['width'] <= width, f'{width}: 확인 창이 화면 밖입니다: {box}')
        check(abs(box['x'] + box['width'] - opener['x'] - opener['width']) <= 1, f'{width}: 확인 창이 「끊기」에서 떨어졌습니다')
        check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), f'{width}: 가로 넘침이 생깁니다')
        check(name.input_value() == '쓰다 만 이름', f'{width}: 입력 중인 이름이 사라졌습니다')
    page.keyboard.press('Escape')


def spans(*locators):
    return [value for locator in locators for box in [locator.bounding_box()] for value in (box['x'], box['width'])]


def label(button):
    return button.inner_text().strip()


def copy_two(env, page, ctx):
    target = project(env, ctx)
    invite(env, target, '첫째 사람')
    invite(env, target, '둘째 사람')
    page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=env.dev.url)
    section = open_upload(env, page, target)
    rows = section.locator('.invite-row[data-invite]')
    rows.nth(1).wait_for()
    both = [rows.nth(0), rows.nth(1)]
    measure = lambda: [value for row in both for value in spans(row.locator('.input'), row.locator('button').first, row.locator('button[aria-haspopup=dialog]'))]
    before = measure()
    for row in both:
        row.get_by_role('button', name='링크 복사').click()
        row.get_by_role('button', name='복사했어요').wait_for()
        after = measure()
        check(all(abs(a - b) <= 1 for a, b in zip(before, after)), f'복사 표시가 바뀌자 주소 칸이나 단추 자리가 움직였습니다: {before} {after}')
        check(near([r.locator('.input').bounding_box()['width'] for r in both]), '두 줄의 주소 칸 오른쪽 끝선이 다릅니다')
    check(label(both[0].locator('button').first) == '링크 복사', '둘째 줄을 복사했는데 첫 줄에도 「복사했어요」가 남아 있습니다')
    section.screenshot(path=str(ctx['out'] / f'invite-copied-{ctx["width"]}-{ctx["theme"]}.png'))
    page.wait_for_timeout(3000)
    labels = [label(row.locator('button').first) for row in both]
    check(labels == ['링크 복사', '링크 복사'], f'3초 뒤 단추 글이 돌아오지 않았습니다: {labels}')


def final_copy(env, page, ctx):
    (env.dev.temp / 'fixtures').mkdir(parents=True, exist_ok=True)
    s = Shorts(env)
    target = s.project(ctx, '완성본 링크', cuts=0, cues=False)
    for _ in start_render(s, target, ['KO']):
        finish_render(env.google, claim_for(env.google, target['id']), render_fixture(env.dev.temp))
    page.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=env.dev.url)
    page.set_default_timeout(15000)
    page.goto(f'{env.dev.url}/p/{target["id"]}/final')
    box = page.locator('.link-box')
    button = box.locator('button')
    button.wait_for()
    measure = lambda: spans(box.locator('.input'), button)
    before = measure()
    button.click()
    box.get_by_role('button', name='복사했어요').wait_for()
    after = measure()
    check(all(abs(a - b) <= 1 for a, b in zip(before, after)), f'완성본 링크 줄이 복사 표시에 움직였습니다: {before} {after}')
    box.screenshot(path=str(ctx['out'] / f'final-link-copied-{ctx["width"]}-{ctx["theme"]}.png'))
    page.wait_for_timeout(3000)
    check(label(button) == '링크 복사', f'3초 뒤 완성본 단추 글이 「{label(button)}」입니다')


def skeleton(env, page, ctx):
    target = project(env, ctx)
    invite(env, target, '뼈대 뒤 사람')
    held = []
    page.route('**/api/invites', lambda route: held.append(route))
    section = open_upload(env, page, target)
    bone = section.locator('.invite-row[aria-busy=true]')
    bone.wait_for()
    before = bone.bounding_box()['height']
    section.screenshot(path=str(ctx['out'] / f'invite-bone-{ctx["width"]}-{ctx["theme"]}.png'))
    for route in held:
        route.continue_()
    row = section.locator('.invite-row[data-invite]').first
    row.wait_for()
    after = row.bounding_box()['height']
    check(abs(before - after) <= 1, f'뼈대 줄 높이 {before}와 받은 뒤 첫 줄 높이 {after}가 다릅니다')


STATES = [('invite-create', create, ()), ('invite-revoke', revoke, ()), ('invite-empty-name', empty_name, ()),
          ('invite-focus', focus, ()), ('invite-error', error, ('failed', 'toast')),
          ('invite-copy', copy_two, ()), ('invite-final-copy', final_copy, ()), ('invite-skeleton', skeleton, ())]
