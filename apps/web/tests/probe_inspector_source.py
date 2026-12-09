import time

from probe_editor import project
from probe_inspector import (CLIPBOARD_JS, INSPECTOR_FIT_JS, OVERFLOW_JS, copied_line, copy_button, free_project, opened,
                             range_line)
from probe_support import LINES_JS, LONG_FILE, check


def long_name_project(env, ctx):
    target = project(env, ctx, '좁은 폭 원본 구간', grid=False)
    media = env.seed.media(target, LONG_FILE)
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'long-name-{time.time_ns()}', 'ops': [
        {'op': 'cut.add', 'args': {'id': 'c_long', 'media': media['id'], 'src_in_t': {'num': 2, 'den': 1}, 'src_out_t': {'num': 4, 'den': 1}, 'seq_in': 0}}]})
    return target


def source_focus_14(env, page, ctx):
    target = free_project(env, ctx, '복사 뒤 초점')
    opened(env, page, target)
    copy_button(page).focus()
    page.keyboard.press('Enter')
    page.get_by_text('복사했어요', exact=True).wait_for()
    check(copy_button(page).evaluate('el => el === document.activeElement'), '복사한 뒤 초점이 복사 단추를 떠났습니다')
    check(page.evaluate(CLIPBOARD_JS) == copied_line(env, page, target), 'Enter로 복사한 글이 화면 값과 다릅니다')


def source_tab_15(env, page, ctx):
    target = free_project(env, ctx, '복사 Tab 순서')
    opened(env, page, target)
    page.get_by_role('button', name='컷 빼기').focus()
    seen = []
    for _ in range(2):
        page.keyboard.press('Tab')
        seen.append(page.evaluate('() => document.activeElement.getAttribute("aria-label")'))
    check(seen == ['원본 구간 복사', '1프레임 앞으로 슬립'], f'Tab 순서가 화면을 읽는 순서가 아닙니다: {seen}')


def source_narrow_16(env, page, ctx):
    target = long_name_project(env, ctx)
    opened(env, page, target)
    check(page.locator('.insp-file .selectable').first.inner_text() == LONG_FILE, '긴 파일 이름 표본이 속성창에 없습니다')
    copy_button(page).click()
    note = page.get_by_text('복사했어요', exact=True)
    note.wait_for()
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), '360에서 원본 구간 줄이 가로로 넘칩니다')
    check(note.evaluate(LINES_JS) == 1 and range_line(page).evaluate(LINES_JS) == 1, '360에서 원본 구간 글이나 복사 표시가 두 줄입니다')
    right = lambda locator: locator.bounding_box()['x'] + locator.bounding_box()['width']
    ends = [right(copy_button(page)), right(note), right(page.get_by_role('button', name='컷 빼기'))]
    check(max(ends) - min(ends) <= 1, f'복사 단추와 표시의 오른쪽 끝이 머리 단추와 어긋납니다: {ends}')
    page.screenshot(path=str(ctx['out'] / 'inspector-source-narrow-360.png'))


def source_error_17(env, page, ctx):
    target = free_project(env, ctx, '복사 실패')
    opened(env, page, target)
    page.evaluate('() => { window.realWrite = navigator.clipboard.writeText.bind(navigator.clipboard); navigator.clipboard.writeText = () => Promise.reject(new Error("denied")); }')
    copy_button(page).click()
    failed = page.get_by_text('복사 못 했어요', exact=True)
    failed.wait_for()
    check(page.get_by_text('복사했어요', exact=True).count() == 0, '실패했는데 성공 표시가 있습니다')
    page.screenshot(path=str(ctx['out'] / f'inspector-source-failed-{ctx["width"]}.png'))
    failed.wait_for(state='detached', timeout=4000)
    page.evaluate('() => { navigator.clipboard.writeText = window.realWrite; }')
    copy_button(page).click()
    page.get_by_text('복사했어요', exact=True).wait_for()
    check(page.evaluate(CLIPBOARD_JS) == copied_line(env, page, target), '다시 누른 복사 글이 화면 값과 다릅니다')


def source_resize_18(env, page, ctx):
    target = free_project(env, ctx, '창 크기 원본 구간')
    opened(env, page, target)
    shown = range_line(page).inner_text()
    for width, height in ((360, 900), (1440, 1000)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(250)
        check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), f'{width} 폭에서 원본 구간 줄이 넘칩니다')
        check(range_line(page).inner_text() == shown and copy_button(page).is_visible(), f'{width} 폭에서 원본 구간 줄이나 복사 단추가 사라졌습니다')


STATES = [
    ('inspector-source-focus-14', source_focus_14, [1440], ()), ('inspector-source-tab-15', source_tab_15, [1440], ()),
    ('inspector-source-narrow-16', source_narrow_16, [360], ()), ('inspector-source-error-17', source_error_17, [1440, 360], ()),
    ('inspector-source-resize-18', source_resize_18, [1440], ()),
]
