from probe_drag import hold, release
from probe_editor import open_editor, settle
from probe_support import LONG_FILE, check, check_inside_window, json_route
from probe_track_ortho_support import (FOCUSED_JS, EMPTY_CELL, SAVE_FAILED, version, stage, until, one, sound, cut_body, lane, middle, grip, opened, shot,
                                         inspector, track_picker, entries, right_click, focused, choose)


def focus_14(env, page, ctx):
    target = stage(env, ctx, '누른 뒤 초점')
    opened(env, page, target)
    clip = sound(page, 'a_hit')
    clip.focus()
    page.keyboard.press('Shift+F10')
    found, items = entries(page, '소리')
    check(found.get_by_role('menuitem').first.evaluate(FOCUSED_JS), '메뉴의 첫 초점이 첫 항목이 아닙니다')
    page.keyboard.press('Escape')
    focused(page, '[data-clip="a_hit"]', '메뉴 Esc 뒤')
    page.keyboard.press('ContextMenu')
    entries(page, '소리')
    page.keyboard.press('Enter')
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'music', '키보드 메뉴 실행')
    focused(page, '[data-clip="a_hit"]', '메뉴로 옮긴 뒤')
    settle(page)
    cut_body(page, 'c_a').focus()
    page.keyboard.press('Shift+F10')
    entries(page, '컷')
    page.keyboard.press('Escape')
    focused(page, '[data-cut="c_a"] .clip-body', '컷 메뉴 Esc 뒤')
    page.keyboard.press('Shift+F10')
    found, _ = entries(page, '컷')
    found.get_by_role('menuitem', name='지우기').click()
    until(env, page, target, lambda d: all(c['id'] != 'c_a' for c in d['cuts']), '메뉴로 컷 지우기')
    page.wait_for_function('() => document.activeElement?.closest(".tl-lane")', timeout=4000)
    settle(page)

    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    picker = track_picker(panel)
    picker.click()
    focused(page, '[role=option][aria-selected=true]', '트랙 고르기를 연 뒤')
    page.keyboard.press('Escape')
    check(picker.evaluate(FOCUSED_JS), '고르기를 Esc로 닫은 뒤 초점이 단추에 없습니다')
    choose(page, panel, 'A1')
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'A1', '트랙 고르기')
    check(track_picker(panel).evaluate(FOCUSED_JS), '고른 뒤 초점이 고르기 단추에 없습니다')


def tab_15(env, page, ctx):
    target = stage(env, ctx, '탭과 Esc')
    opened(env, page, target)
    cut_body(page, 'c_a').click()
    panel = inspector(page, '고른 컷')
    picker = track_picker(panel)
    panel.get_by_role('button', name='원본 구간 복사').focus()
    page.keyboard.press('Tab')
    check(picker.evaluate(FOCUSED_JS), f'원본 구간 복사 다음 Tab이 트랙 고르기가 아닙니다: {page.evaluate("() => document.activeElement.outerHTML.slice(0, 100)")}')
    page.keyboard.press('Tab')
    check(page.evaluate('() => document.activeElement.getAttribute("aria-label")') == '시작 1프레임 빼기', '트랙 다음 Tab이 시작 칸이 아닙니다')
    base = version(env, target)
    picker.focus()
    page.keyboard.press('ArrowDown')
    page.get_by_role('listbox', name='트랙').wait_for()
    page.keyboard.press('Delete')
    page.keyboard.press('Alt+ArrowUp')
    page.keyboard.press('Escape')
    check(page.get_by_role('listbox').count() == 0 and panel.count() == 1, 'Esc가 목록만 닫지 않았습니다')
    page.wait_for_timeout(500)
    check(version(env, target) == base, '열린 목록의 키가 타임라인을 바꿨습니다')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Tab')
    check(page.get_by_role('listbox').count() == 0, 'Tab이 목록을 닫지 않습니다')
    sound(page, 'a_hit').click()
    sound(page, 'a_hit').focus()
    page.keyboard.press('Shift+F10')
    entries(page, '소리')
    page.keyboard.press('Escape')
    check(page.get_by_role('menu').count() == 0 and inspector(page, '고른 소리').count() == 1, '메뉴의 Esc가 선택까지 풀었습니다')
    page.keyboard.press('Tab')
    check(not page.evaluate('() => Boolean(document.activeElement.closest(".edge"))'), '손잡이가 초점을 받습니다')


def narrow_16(env, page, ctx):
    long_track = LONG_FILE
    target = stage(env, ctx, '좁은 폭 긴 이름', extra=[
        {'op': 'audio.set_track', 'args': {'track': long_track, 'kind': 'sfx'}},
        {'op': 'audio.update_clip', 'target_id': 'a_hit', 'args': {'track': long_track}},
    ])
    open_editor(env, page, target)
    fits = '() => document.documentElement.scrollWidth <= innerWidth'
    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    panel.wait_for()
    check(track_picker(panel).count() == 1, '좁은 폭의 소리 속성창에 트랙 행이 없습니다')
    row = track_picker(panel).bounding_box()
    box = panel.bounding_box()
    check(row['x'] >= box['x'] and row['x'] + row['width'] <= box['x'] + box['width'] + 1, f'트랙 고르기가 속성창을 넘칩니다: {row} / {box}')
    check(row['height'] <= 40, f'긴 트랙 이름이 고르기를 두 줄로 만듭니다: {row}')
    check(page.evaluate(fits), '소리 속성창에서 가로 넘침')
    track_picker(panel).click()
    listbox = page.get_by_role('listbox', name='트랙')
    check_inside_window(page, listbox, '긴 이름 트랙 목록')
    shot(page, ctx, 'track-list')
    page.keyboard.press('Escape')
    found, _ = right_click(page, sound(page, 'a_hit'), '소리')
    check_inside_window(page, found, '좁은 폭 소리 메뉴')
    page.keyboard.press('Escape')
    cut_body(page, 'c_a').click()
    panel = inspector(page, '고른 컷')
    panel.wait_for()
    for name in ('시작', '끝'):
        field = panel.get_by_label(name, exact=True)
        check(field.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), f'좁은 폭에서 {name} 값이 잘립니다')
    check(page.evaluate(fits), '컷 속성창에서 가로 넘침')
    page.locator('.tl').evaluate('el => { el.scrollTop = 0; }')
    track_picker(panel).scroll_into_view_if_needed()


def error_17(env, page, ctx):
    target = stage(env, ctx, '트랙 이동 저장 실패')
    opened(env, page, target)
    page.route('**/batch', json_route(500, {'error': 'probe'}))
    toast = page.locator('.toast', has_text='저장하지 못해 되돌렸어요')

    def undone(selector, what):
        toast.wait_for()
        page.locator(selector).wait_for()
        check(page.locator('.clip-ghost, .tl-newrow').count() == 0, f'{what}: 실패 뒤 끌기 흔적이 남았습니다')
        page.get_by_role('button', name='닫기').click()
        toast.wait_for(state='detached')

    start = grip(sound(page, 'a_hit'))
    hold(page, start, (start[0], middle(lane(page, 'A1'))))
    release(page)
    undone('.tl-lane[data-track="sfx"] [data-clip="a_hit"]', '다른 트랙으로 끌기')
    start = grip(sound(page, 'a_hit'))
    hold(page, start, (start[0], middle(lane(page, 'A1')) + lane(page, 'A1').bounding_box()['height']))
    release(page)
    undone('.tl-lane[data-track="sfx"] [data-clip="a_hit"]', '새 트랙 놓기')
    check(lane(page, 'A2').count() == 0, '실패한 새 트랙 줄이 남았습니다')
    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    choose(page, panel, 'A1')
    toast.wait_for()
    page.wait_for_function('() => document.querySelector(\'[data-clip="a_hit"]\').closest(".tl-lane").dataset.track === "sfx"')
    check(track_picker(panel).inner_text().strip() == 'sfx', '실패 뒤 고르기가 원래 트랙으로 돌아오지 않습니다')
    page.unroute('**/batch')


def resize_18(env, page, ctx):
    target = stage(env, ctx, '창 크기 바꾸기')
    opened(env, page, target)
    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    track_picker(panel).click()
    page.get_by_role('listbox', name='트랙').wait_for()
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(300)
    check(page.get_by_role('listbox').count() == 0, '폭을 바꿔도 트랙 목록이 남습니다')
    check(panel.count() == 1 and track_picker(panel).inner_text().strip() == 'sfx', '폭을 바꾸자 선택이 풀렸습니다')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 가로 넘침')
    right_click(page, sound(page, 'a_hit'), '소리')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(300)
    check(page.get_by_role('menu').count() == 0, '폭을 바꿔도 메뉴가 남습니다')
    check(panel.count() == 1, '넓은 폭으로 돌아오며 선택이 풀렸습니다')


STATES = [
    ('ortho-focus-14', focus_14, [1440], EMPTY_CELL),
    ('ortho-tab-15', tab_15, [1440], EMPTY_CELL),
    ('ortho-narrow-16', narrow_16, [360], EMPTY_CELL),
    ('ortho-error-17', error_17, [1440], EMPTY_CELL + SAVE_FAILED),
    ('ortho-resize-18', resize_18, [1440], EMPTY_CELL),
]
