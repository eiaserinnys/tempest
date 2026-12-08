import re
import time

from probe_invite import invite, worker_window
from probe_people import FILE_INPUT, GAON, NO_OVERFLOW, open_project, send, team, worker_sends
from probe_support import LINES_JS, LONG_FILE, LONG_TITLE, MIB, check, check_inside_window, check_toast_clear, near

MENU_OPEN = ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 줄 메뉴가 아래 줄을 덮는 것은 의도한 겹침'},
             {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 줄 메뉴의 그림자가 덮은 아래 줄 글자'})
TOAST_OPEN = ({'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 아래 판을 덮는 것은 의도한 겹침'},
              {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})
REFUSED = {'rule': 'console-error', 'selector': 'console', 'why': '이 상태를 보이려고 일부러 만든 서버 거절과 실패 응답을 브라우저가 기록한 것'}
ROW_ACTIONS = '.up-row'
FIXED_CONTROLS = ['.up-drop button', '.invite input']
MOVE_LABEL = '다른 프로젝트로 옮기기'
FOCUS_JS = '''() => { const el = document.activeElement; if (el === document.body) return 'body';
  return el.getAttribute('aria-label') === '더 보기' ? el.closest('.up-row').querySelector('.name').textContent : el.textContent.trim(); }'''
PLACE_JS = '''() => { const box = document.querySelector('.up-list .toast').getBoundingClientRect();
  const anchor = s => document.querySelector(s).getBoundingClientRect().top;
  return {top: box.top, bottom: box.bottom, header: document.querySelector('.ptop').getBoundingClientRect().bottom, height: innerHeight,
          anchors: [anchor('.up-list > .toast-anchor'), anchor('.invite > .toast-anchor')]}; }'''
VERB_JS = '''(toast, verb) => { const walk = document.createTreeWalker(toast, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) { const node = walk.currentNode; const at = node.textContent.indexOf(verb); if (at < 0) continue;
    const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + verb.length);
    const rects = [...range.getClientRects()]; const box = toast.getBoundingClientRect();
    return rects.length === 1 && rects[0].left >= box.left && rects[0].right <= box.right; }
  return false; }'''


def focused(locator):
    return locator.evaluate('el => el === document.activeElement')


def stamp():
    return time.time_ns()


def listed(env, target, name):
    return any(m['name'] == name for m in env.dev.call('GET', f'/api/media?project_id={target["id"]}'))


def row_of(page, name):
    return page.locator('.up-row', has_text=name)


def opener(row):
    return row.get_by_role('button', name='더 보기')


def open_menu(row):
    opener(row).click()
    menu = row.get_by_role('menu')
    menu.wait_for()
    return menu


def sibling_projects(env, ctx, label, long_title=False):
    category = f'{label} {ctx["width"]}'
    first = env.dev.project(f'{label} 시작 {stamp()}', 'longform', category)
    second = env.dev.project(LONG_TITLE if long_title else f'{label} 도착 {stamp()}', 'longform', category)
    return first, second


def director_upload(env, page, target, *names):
    open_project(page, env.dev, target)
    page.locator(FILE_INPUT).set_input_files([str(env.dev.write_file(name, MIB)[0]) for name in names])
    for name in names:
        row_of(page, name).locator('.badge.ok').wait_for(timeout=30000)


def shot(page, ctx, name):
    page.screenshot(path=str(ctx['out'] / f'{name}-{ctx["width"]}.png'))


def worker_trash(env, page, ctx):
    target, first, _ = team(env, ctx)
    name = f'지울_촬영_{stamp()}.mp4'
    context, window = worker_window(env, page, first['url'])
    try:
        window.set_default_timeout(15000)
        send(env, page, window, env.google, target, name)
        row = row_of(window, name)
        menu = open_menu(row)
        check([i.strip() for i in menu.get_by_role('menuitem').all_inner_texts()] == ['지우기'], f'작업자 줄 메뉴에 지우기 하나만 있어야 합니다: {menu.inner_text()!r}')
        check(menu.get_by_role('menuitem', name=re.compile('옮기기')).count() == 0, '작업자 줄 메뉴에 옮기기 항목이 있습니다')
        check_inside_window(window, menu, '작업자 줄 메뉴')
        menu.get_by_role('menuitem', name='지우기').click()
        row.wait_for(state='detached')
        note = window.locator('.toast')
        note.wait_for()
        check(name in note.inner_text(), f'알림에 지운 파일 이름이 없습니다: {note.inner_text()!r}')
        check(not listed(env, target, name), '지웠는데 서버 목록에 남아 있습니다')
        check_toast_clear(window, [ROW_ACTIONS, '.up-drop'], '지운 뒤')
        check(window.evaluate(NO_OVERFLOW), '지운 뒤 가로 넘침이 있습니다')
        shot(window, ctx, 'media-trash-toast')
        note.get_by_role('button', name='되돌리기').click()
        row.wait_for()
        check(listed(env, target, name) and window.locator('.toast').count() == 0, '되돌리기 뒤 줄이 돌아오지 않았습니다')
        window.reload()
        row.wait_for()
        open_menu(row).get_by_role('menuitem', name='지우기').click()
        row.wait_for(state='detached')
        window.get_by_role('button', name='되돌리기').click()
        row.wait_for()
        check(listed(env, target, name), '새로 고친 뒤 지우고 되돌린 줄이 서버에 없습니다')
        check(window.evaluate(NO_OVERFLOW), '되돌린 뒤 가로 넘침이 있습니다')
    finally:
        context.close()


def scroll_y(page):
    return page.evaluate('() => scrollY')


def delete_row(page, name):
    row = row_of(page, name)
    row.evaluate('el => el.scrollIntoView({block: "center"})')
    item = open_menu(row).get_by_role('menuitem', name='지우기')
    item.scroll_into_view_if_needed()
    height, before = row.bounding_box()['height'], scroll_y(page)
    item.click()
    return row, height, before


def check_placed(page, what):
    page.locator('.up-list .toast').wait_for()
    seen = page.evaluate(PLACE_JS)
    check(seen['top'] >= seen['header'] - 0.5 and seen['bottom'] <= seen['height'] + 0.5, f'{what}: 알림이 머리 바 아래의 창 안에 없습니다: {seen}')
    check(near(seen['anchors']), f'{what}: 초대 링크 알림과 다른 자리입니다: {seen["anchors"]}')
    check_toast_clear(page, [], what)
    if scroll_y(page) == 0:
        check_toast_clear(page, FIXED_CONTROLS, what)


def close_notice(page, keyboard, expected, what):
    button = page.locator('.up-list .toast').get_by_role('button', name='알림 닫기')
    before = scroll_y(page)
    if keyboard:
        button.focus()
        page.keyboard.press('Enter')
    else:
        button.click()
    page.locator('.up-list .toast').wait_for(state='detached')
    page.wait_for_timeout(100)
    check(page.evaluate(FOCUS_JS) == expected, f'{what}: 알림을 닫은 뒤 초점이 {expected!r}가 아니라 {page.evaluate(FOCUS_JS)!r}입니다')
    check(scroll_y(page) == before, f'{what}: 알림을 닫자 스크롤이 {before}에서 {scroll_y(page)}로 바뀝니다')


def use_in_document(env, target, names, source=None):
    ids = {m['name']: m['id'] for m in env.dev.call('GET', f'/api/media?project_id={(source or target)["id"]}')}
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'used-{stamp()}', 'ops': [
        {'op': 'cut.add', 'args': {'id': f'c_used_{i}', 'media': ids[name], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 1, 'den': 1}, 'seq_in': i * 600}}
        for i, name in enumerate(names)]})


def long_list(env, page, ctx):
    a, _ = sibling_projects(env, ctx, '긴 목록')
    ns = stamp()
    director_upload(env, page, a, *[f'긴목록_{i:02d}_{ns}.mp4' for i in range(12)])
    ids = {m['name']: m['id'] for m in env.dev.call('GET', f'/api/media?project_id={a["id"]}')}

    def reload():
        page.reload()
        page.locator('.up-row .row-menu').nth(11).wait_for()
        page.locator('.invite input').first.wait_for()
        page.evaluate('() => window.scrollTo(0, 0)')
        return page.locator('.up-row .name').all_inner_texts()

    for end, keyboard in ((0, True), (-1, False)):
        names = reload()
        name, neighbor = names[end], names[1 if end == 0 else -2]
        what = f'긴 목록 {"첫" if end == 0 else "끝"} 줄 지우기'
        row, height, before = delete_row(page, name)
        row.wait_for(state='detached')
        check_placed(page, what)
        page.wait_for_timeout(200)
        check(focused(page.get_by_role('button', name='되돌리기')), f'{what}: 초점이 「되돌리기」에 없습니다')
        check(0 <= before - scroll_y(page) <= height + 1, f'{what}: 스크롤이 줄 높이 {height}보다 크게 움직입니다({before}에서 {scroll_y(page)})')
        if end == 0:
            shot(page, ctx, 'media-trash-long-first')
        close_notice(page, keyboard, neighbor, what)
        env.dev.call('POST', f'/api/media/{ids[name]}/restore', {})
    names = reload()
    page.route('**/api/media/*', lambda route: route.fulfill(status=500, content_type='application/json', body='{"error":"boom"}') if route.request.method == 'DELETE' else route.fallback())

    def refused(kind, message):
        for end, keyboard in ((0, False), (-1, True)):
            what = f'긴 목록 {"첫" if end == 0 else "끝"} 줄 {kind}'
            page.evaluate('() => window.scrollTo(0, 0)')
            row, _, _ = delete_row(page, names[end])
            page.locator('.up-list .toast').get_by_text(message).wait_for()
            check_placed(page, what)
            check(row.count() == 1, f'{what}: 줄이 사라집니다')
            if end == -1:
                shot(page, ctx, f'media-trash-long-{kind}')
            close_notice(page, keyboard, names[end], what)

    refused('500', '지우지 못했어요')
    page.unroute('**/api/media/*')
    use_in_document(env, a, [names[0], names[-1]])
    names = reload()
    refused('409', '지울 수 없어요')


def short_list(env, page, ctx):
    a, b = sibling_projects(env, ctx, '짧은 목록')
    ns = stamp()
    director_upload(env, page, a, f'boss_rush_{ns}.mp4', f'field_night_{ns}.mp4')
    page.reload()
    page.locator('.up-row .row-menu').nth(1).wait_for()
    page.locator('.invite input').first.wait_for()
    first, second = page.locator('.up-row .name').all_inner_texts()
    open_menu(row_of(page, first)).get_by_role('menuitem', name=MOVE_LABEL).click()
    row_of(page, first).get_by_role('menuitem', name=b['title']).click()
    row_of(page, first).wait_for(state='detached')
    check_placed(page, '짧은 목록 옮기기')
    shot(page, ctx, 'media-trash-short-move')
    close_notice(page, True, second, '옮긴 뒤')
    open_menu(row_of(page, second)).get_by_role('menuitem', name='지우기').click()
    row_of(page, second).wait_for(state='detached')
    check_placed(page, '짧은 목록 마지막 파일 지우기')
    shot(page, ctx, 'media-trash-short-delete')
    close_notice(page, False, '파일 고르기', '목록이 빈 뒤')


def check_names(page, ctx, verb, count, what):
    toast = page.locator('.up-list .toast')
    toast.wait_for()
    names = toast.locator('.grow .ell')
    check(names.count() == count, f'{what}: 말줄임하는 이름 칸이 {count}개가 아니라 {names.count()}개입니다')
    for name in names.all():
        box = name.evaluate('el => ({rects: el.getClientRects().length, cut: el.scrollWidth > el.clientWidth, width: el.clientWidth})')
        check(box['rects'] == 1 and name.evaluate(LINES_JS) == 1 and box['cut'] and box['width'] >= 40, f'{what}: 긴 이름이 읽을 수 있는 한 줄 말줄임이 아닙니다: {box}')
    check(toast.evaluate(VERB_JS, verb), f'{what}: 「{verb}」가 한 줄로 알림 안에 보이지 않습니다')
    check_inside_window(page, toast, f'{what} 알림')
    check_toast_clear(page, [], what)
    check(page.evaluate(NO_OVERFLOW), f'{what}: 가로 넘침이 있습니다')
    shot(page, ctx, f'media-trash-names-{what}')


def long_names(env, page, ctx):
    a, b = sibling_projects(env, ctx, '긴 이름 알림', long_title=True)
    director_upload(env, page, a, LONG_FILE)
    page.reload()
    row = row_of(page, LONG_FILE)
    row.wait_for()
    open_menu(row).get_by_role('menuitem', name=MOVE_LABEL).click()
    row.get_by_role('menuitem').first.click()
    row.wait_for(state='detached')
    check_names(page, ctx, '옮겼어요', 2, '옮기기')
    page.get_by_role('button', name='되돌리기').click()
    row.wait_for()
    open_menu(row).get_by_role('menuitem', name='지우기').click()
    row.wait_for(state='detached')
    check_names(page, ctx, '지웠어요', 1, '지우기')
    page.get_by_role('button', name='되돌리기').click()
    row.wait_for()
    use_in_document(env, b, [LONG_FILE], source=a)
    open_menu(row).get_by_role('menuitem', name='지우기').click()
    page.locator('.up-list .toast').get_by_text('지울 수 없어요').wait_for()
    check_names(page, ctx, '지울 수 없어요', 1, '사용중')


def director_move(env, page, ctx):
    a, b = sibling_projects(env, ctx, '옮기기')
    ns = stamp()
    mine, theirs = f'감독_옮김_{ns}.mp4', f'가온_옮김_{ns}.mp4'
    worker_sends(env, page, invite(env, a, GAON), a, theirs)
    director_upload(env, page, a, mine)
    page.reload()
    row_of(page, mine).wait_for()
    page.locator('.invite input').first.wait_for()
    row = row_of(page, mine)
    menu = open_menu(row)
    check([i.strip() for i in menu.get_by_role('menuitem').all_inner_texts()] == [MOVE_LABEL, '지우기'], f'디렉터 줄 메뉴 항목이 다릅니다: {menu.inner_text()!r}')
    submenu = menu.get_by_role('menuitem', name=MOVE_LABEL)
    check(focused(submenu), '디렉터 줄 메뉴의 첫 초점이 옮기기가 아닙니다')
    check(submenu.get_attribute('aria-haspopup') == 'menu' and submenu.locator('svg').count() == 2, '옮기기에 다음 목록이 열린다는 표시가 없습니다')
    shot(page, ctx, 'media-move-menu')
    menu.get_by_role('menuitem', name='다른 프로젝트로 옮기기').click()
    options = menu.get_by_role('menuitem')
    check(options.all_inner_texts() == [b['title']], f'옮길 곳 목록이 같은 대분류의 다른 프로젝트가 아닙니다: {options.all_inner_texts()}')
    check(focused(options.first), '옮길 곳 목록을 열었는데 첫 항목에 초점이 없습니다')
    check_inside_window(page, menu, '옮길 곳 목록')
    shot(page, ctx, 'media-move-destinations')
    options.first.click()
    row.wait_for(state='detached')
    check(page.locator('.toast').inner_text().startswith(mine), f'옮김 알림이 파일 이름으로 시작하지 않습니다: {page.locator(".toast").inner_text()!r}')
    check(listed(env, b, mine) and not listed(env, a, mine), '옮긴 파일이 대상 프로젝트로 가지 않았습니다')
    page.goto(f'{env.dev.url}/p/{b["id"]}')
    row_of(page, mine).wait_for()
    check(row_of(page, mine).locator('xpath=ancestor::*[@role="group"]').get_attribute('aria-label') == '내가 올린 파일', '대상 프로젝트 올리기 목록의 「내가 올린 파일」에 없습니다')
    page.goto(f'{env.dev.url}/p/{a["id"]}')
    team_row = row_of(page, theirs)
    team_row.wait_for()
    open_menu(team_row).get_by_role('menuitem', name='다른 프로젝트로 옮기기').click()
    team_row.get_by_role('menuitem', name=b['title']).click()
    team_row.wait_for(state='detached')
    page.get_by_role('button', name='되돌리기').click()
    team_row.wait_for()
    check(listed(env, a, theirs) and not listed(env, b, theirs), '옮기기를 되돌리자 원래 프로젝트로 돌아오지 않았습니다')
    check(page.evaluate(NO_OVERFLOW), '옮긴 뒤 가로 넘침이 있습니다')


def used_blocked(env, page, ctx):
    a = env.dev.project(f'쓰는 파일 {stamp()}', 'longform', f'쓰는 파일 시험 {ctx["width"]}')
    name = f'쓰는_촬영_{stamp()}.mp4'
    director_upload(env, page, a, name)
    media = next(m for m in env.dev.call('GET', f'/api/media?project_id={a["id"]}') if m['name'] == name)
    version = env.dev.call('GET', f'/api/projects/{a["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{a["id"]}/batch', {'base_version': version, 'batch_id': f'used-{stamp()}', 'ops': [
        {'op': 'cut.add', 'args': {'id': 'c_used', 'media': media['id'], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 1, 'den': 1}, 'seq_in': 0}}]})
    page.reload()
    row = row_of(page, name)
    row.wait_for()
    open_menu(row).get_by_role('menuitem', name='지우기').click()
    note = page.locator('.toast')
    note.wait_for()
    check(a['title'] in note.inner_text() and '지울 수 없어요' in note.inner_text(), f'사용 중 안내에 프로젝트 이름이 없습니다: {note.inner_text()!r}')
    check(row.count() == 1 and listed(env, a, name), '쓰는 파일인데 줄이 사라지거나 지워졌습니다')
    check(note.get_by_role('button').count() == 1, '사용 중 안내에 닫기 밖의 단추가 있습니다(다시 시도가 의미 없음)')
    check_toast_clear(page, [ROW_ACTIONS, '.up-drop'], '사용 중 안내')
    shot(page, ctx, 'media-trash-used')


def focus_14(env, page, ctx):
    a, _ = sibling_projects(env, ctx, '초점')
    name = f'초점_촬영_{stamp()}.mp4'
    director_upload(env, page, a, name)
    page.locator('.invite input').first.wait_for()
    row = row_of(page, name)
    button = opener(row)
    button.focus()
    page.keyboard.press('Enter')
    menu = row.get_by_role('menu')
    menu.wait_for()
    check(focused(menu.get_by_role('menuitem', name=MOVE_LABEL)), '키보드로 메뉴를 열었는데 첫 초점이 옮기기가 아닙니다')
    page.keyboard.press('Escape')
    check(menu.count() == 0 and focused(button), 'Esc 뒤 초점이 줄 메뉴 단추로 돌아가지 않았습니다')
    open_menu(row)
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    row.wait_for(state='detached')
    undo = page.get_by_role('button', name='되돌리기')
    undo.wait_for()
    check(focused(undo), '지운 뒤 초점이 알림의 「되돌리기」에 없습니다')
    page.keyboard.press('Enter')
    row.wait_for()
    page.wait_for_function('([name]) => document.activeElement && document.activeElement.getAttribute("aria-haspopup") === "menu" && document.activeElement.closest(".up-row").textContent.includes(name)', arg=[name])


def tab_15(env, page, ctx):
    a, _ = sibling_projects(env, ctx, '탭 순서')
    name = f'탭_촬영_{stamp()}.mp4'
    director_upload(env, page, a, name)
    page.locator('.invite input').first.wait_for()
    row = row_of(page, name)
    button = opener(row)
    menu = open_menu(row)
    items = menu.get_by_role('menuitem')
    check([i.strip() for i in items.all_inner_texts()] == [MOVE_LABEL, '지우기'] and focused(items.nth(0)), '디렉터 메뉴가 옮기기부터 시작하지 않습니다')
    page.keyboard.press('ArrowDown')
    check(focused(items.nth(1)), '아래 화살표가 둘째 항목으로 가지 않습니다')
    page.keyboard.press('ArrowDown')
    check(focused(items.nth(0)), '아래 화살표가 끝에서 처음으로 돌아오지 않습니다')
    page.keyboard.press('ArrowUp')
    check(focused(items.nth(1)), '위 화살표가 끝 항목으로 가지 않습니다')
    before = page.locator('.up-row').count()
    page.keyboard.press('Escape')
    check(menu.count() == 0 and focused(button) and page.locator('.up-row').count() == before and page.locator('.toast').count() == 0, 'Esc가 메뉴만 닫지 않고 화면을 바꿨습니다')
    open_menu(row)
    page.keyboard.press('Tab')
    check(menu.count() == 0, 'Tab이 메뉴를 닫지 않습니다')
    open_menu(row).get_by_role('menuitem', name='다른 프로젝트로 옮기기').click()
    page.keyboard.press('Escape')
    check(menu.count() == 0 and focused(button), '옮길 곳 목록에서 Esc가 메뉴 전체를 닫고 단추로 돌아오지 않습니다')
    page.locator('.ptitle').click()
    for _ in range(14):
        page.keyboard.press('Tab')
        box = page.evaluate('() => { const el = document.activeElement; const r = el.getBoundingClientRect(); return {w: r.width, h: r.height, inMenu: !!el.closest(".pop")}; }')
        check(box['w'] > 0 and box['h'] > 0 and not box['inMenu'], f'Tab이 보이지 않는 요소나 닫힌 메뉴에 들어갑니다: {box}')


def narrow_16(env, page, ctx):
    a, _ = sibling_projects(env, ctx, '좁은 폭', long_title=True)
    director_upload(env, page, a, LONG_FILE)
    row = row_of(page, LONG_FILE)
    menu = open_menu(row)
    check_inside_window(page, menu, '좁은 폭 줄 메뉴')
    check(page.evaluate(NO_OVERFLOW), '좁은 폭에서 메뉴를 열자 가로 넘침이 생깁니다')
    menu.get_by_role('menuitem', name='다른 프로젝트로 옮기기').click()
    check_inside_window(page, menu, '좁은 폭 옮길 곳 목록')
    check(page.evaluate(NO_OVERFLOW), '좁은 폭에서 옮길 곳 목록이 가로 넘침을 만듭니다')
    option = menu.get_by_role('menuitem').first
    check(option.locator('.ell').evaluate(LINES_JS) == 1 and option.locator('.ell').evaluate('el => el.scrollWidth > el.clientWidth'), '긴 프로젝트 이름이 한 줄 말줄임으로 줄지 않았습니다')
    shot(page, ctx, 'media-trash-narrow-destinations')
    page.keyboard.press('Escape')
    open_menu(row).get_by_role('menuitem', name='지우기').click()
    row.wait_for(state='detached')
    check(page.evaluate(NO_OVERFLOW), '긴 파일 이름 알림이 가로 넘침을 만듭니다')
    check_toast_clear(page, [ROW_ACTIONS, '.up-drop'], '긴 이름 지움')
    shot(page, ctx, 'media-trash-narrow-toast')


def error_17(env, page, ctx):
    a, _ = sibling_projects(env, ctx, '실패')
    name = f'실패_촬영_{stamp()}.mp4'
    director_upload(env, page, a, name)
    row = row_of(page, name)
    page.route('**/api/media/*', lambda route: route.fulfill(status=500, content_type='application/json', body='{"error":"boom"}') if route.request.method == 'DELETE' else route.fallback())
    open_menu(row).get_by_role('menuitem', name='지우기').click()
    note = page.locator('.toast')
    note.get_by_text('지우지 못했어요').wait_for()
    check(row.count() == 1 and listed(env, a, name), '지우기가 실패했는데 줄이 사라졌습니다')
    retry = note.get_by_role('button', name='다시 시도')
    check(retry.count() == 1, '지우기 실패 알림에 다시 시도가 없습니다')
    check_toast_clear(page, [ROW_ACTIONS, '.up-drop'], '지우기 실패')
    shot(page, ctx, 'media-trash-error')
    page.unroute('**/api/media/*')
    retry.click()
    row.wait_for(state='detached')
    check(not listed(env, a, name) and page.get_by_role('button', name='되돌리기').count() == 1, '다시 시도가 지우지 못했습니다')
    page.route('**/api/media/*/restore', lambda route: route.fulfill(status=500, content_type='application/json', body='{"error":"boom"}'))
    page.get_by_role('button', name='되돌리기').click()
    page.locator('.toast').get_by_text('되돌리지 못했어요').wait_for()
    page.unroute('**/api/media/*/restore')
    page.get_by_role('button', name='다시 시도').click()
    row.wait_for()
    check(listed(env, a, name), '되돌리기 다시 시도가 줄을 돌려주지 못했습니다')


def resize_18(env, page, ctx):
    a, _ = sibling_projects(env, ctx, '폭 바꾸기')
    name = f'폭_촬영_{stamp()}.mp4'
    director_upload(env, page, a, name)
    row = row_of(page, name)
    typed = page.locator('.invite input').first
    typed.fill('입력 중인 이름')
    open_menu(row)
    page.set_viewport_size({'width': 390, 'height': 900})
    page.wait_for_function('() => getComputedStyle(document.querySelector(".up-row")).gridTemplateColumns.split(" ").length <= 3')
    check(row.get_by_role('menu').count() == 0, '폭을 바꿨는데 열린 메뉴가 엉뚱한 자리에 남아 있습니다')
    check(page.evaluate(NO_OVERFLOW) and opener(row).is_visible(), '좁은 폭에서 줄 메뉴 단추가 깨졌습니다')
    open_menu(row).get_by_role('menuitem', name='지우기').click()
    row.wait_for(state='detached')
    page.set_viewport_size({'width': ctx['width'], 'height': 900})
    page.wait_for_function('() => getComputedStyle(document.querySelector(".up-drop")).display !== "none"')
    note = page.locator('.toast')
    check(note.count() == 1 and page.get_by_role('button', name='되돌리기').is_visible(), '폭을 되돌리자 알림이 사라졌습니다')
    check_toast_clear(page, [ROW_ACTIONS, '.up-drop'], '폭 바꾼 뒤')
    page.get_by_role('button', name='되돌리기').click()
    row.wait_for()
    check(typed.input_value() == '입력 중인 이름', '폭을 바꾸고 되돌리자 입력 중인 글이 사라집니다')
    check(page.evaluate(NO_OVERFLOW), '폭을 되돌린 뒤 가로 넘침이 있습니다')


STATES = [
    ('media-trash', worker_trash, [1440, 1100, 390], (*MENU_OPEN, *TOAST_OPEN)),
    ('media-move', director_move, [1440, 390], (*MENU_OPEN, *TOAST_OPEN)),
    ('media-trash-used', used_blocked, [1440], (*MENU_OPEN, *TOAST_OPEN, REFUSED)),
    ('media-trash-focus-14', focus_14, [1440], (*MENU_OPEN, *TOAST_OPEN)),
    ('media-trash-tab-15', tab_15, [1440], MENU_OPEN),
    ('media-trash-narrow-16', narrow_16, [360], (*MENU_OPEN, *TOAST_OPEN)),
    ('media-trash-error-17', error_17, [1440], (*MENU_OPEN, *TOAST_OPEN, REFUSED)),
    ('media-trash-resize-18', resize_18, [1440], (*MENU_OPEN, *TOAST_OPEN)),
    ('media-trash-long-list', long_list, [1440, 390, 360], (*MENU_OPEN, *TOAST_OPEN, REFUSED)),
    ('media-trash-short-list', short_list, [1440, 390, 360], (*MENU_OPEN, *TOAST_OPEN)),
    ('media-trash-long-names', long_names, [360], (*MENU_OPEN, *TOAST_OPEN, REFUSED)),
]
