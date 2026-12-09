from probe_inspector import (CLIPBOARD_JS, INSPECTOR_FIT_JS, OVERFLOW_JS, REAL_NAME, check_same_layout, check_whole_name, copied_line,
                             copy_button, free_project, named_project, opened, range_line, rest_layout, status_text)
from probe_support import LINES_JS, LONG_FILE, check


def source_focus_14(env, page, ctx):
    target = free_project(env, ctx, '복사 뒤 초점')
    opened(env, page, target)
    copy_button(page).focus()
    page.keyboard.press('Enter')
    status_text(page, '복사했어요').wait_for()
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
    target = named_project(env, ctx, LONG_FILE)
    opened(env, page, target)
    check(page.locator('.insp-file .selectable').first.inner_text() == LONG_FILE, '긴 파일 이름 표본이 속성창에 없습니다')
    rest = rest_layout(page)
    copy_button(page).click()
    status_text(page, '복사했어요').wait_for()
    page.mouse.move(0, 0)
    check_same_layout(page, rest, '360 긴 이름 복사 성공')
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), '360에서 원본 구간 줄이 가로로 넘칩니다')
    check(range_line(page).evaluate(LINES_JS) == 1, '360에서 원본 구간 글이 두 줄입니다')
    right = lambda locator: locator.bounding_box()['x'] + locator.bounding_box()['width']
    ends = [right(copy_button(page)), right(page.get_by_role('button', name='컷 빼기'))]
    check(max(ends) - min(ends) <= 1, f'복사 단추의 오른쪽 끝이 머리 단추와 어긋납니다: {ends}')
    page.screenshot(path=str(ctx['out'] / 'inspector-source-narrow-360.png'))


def source_error_17(env, page, ctx):
    target = named_project(env, ctx, REAL_NAME)
    opened(env, page, target)
    shot = lambda state: page.locator('.insp').screenshot(path=str(ctx['out'] / f'inspector-source-{state}-{ctx["width"]}.png'))
    rest, icon = rest_layout(page), copy_button(page).inner_html()
    check_whole_name(page, f'{ctx["width"]} 평소')
    shot('rest')
    page.evaluate('() => { window.realWrite = navigator.clipboard.writeText.bind(navigator.clipboard); navigator.clipboard.writeText = () => Promise.reject(new Error("denied")); }')
    copy_button(page).click()
    status_text(page, '복사 못 했어요').wait_for()
    page.mouse.move(0, 0)
    check_same_layout(page, rest, f'{ctx["width"]} 복사 실패')
    check_whole_name(page, f'{ctx["width"]} 복사 실패')
    failed_icon = copy_button(page).inner_html()
    check(status_text(page, '복사했어요').count() == 0, '실패했는데 성공 표시가 있습니다')
    shot('failed')
    status_text(page, '복사 못 했어요').wait_for(state='detached', timeout=4000)
    check(copy_button(page).inner_html() == icon, '실패 2초 뒤 복사 아이콘으로 돌아오지 않았습니다')
    page.evaluate('() => { navigator.clipboard.writeText = window.realWrite; }')
    copy_button(page).click()
    status_text(page, '복사했어요').wait_for()
    page.mouse.move(0, 0)
    check_same_layout(page, rest, f'{ctx["width"]} 다시 눌러 성공')
    check(len({icon, failed_icon, copy_button(page).inner_html()}) == 3, '평소, 성공, 실패의 단추 아이콘이 서로 갈리지 않습니다')
    shot('copied')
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
    splitter = page.get_by_role('separator', name='편집 속성 크기')
    splitter.focus()
    for _ in range(60):
        page.keyboard.press('ArrowRight')
    rest = rest_layout(page)
    check(page.locator('.insp').bounding_box()['width'] == 220, '속성창이 최소 폭 220까지 줄지 않았습니다')
    copy_button(page).click()
    status_text(page, '복사했어요').wait_for()
    page.mouse.move(0, 0)
    check_same_layout(page, rest, '속성창 220 복사 성공')
    line, button = range_line(page).bounding_box(), copy_button(page).bounding_box()
    check(line['x'] + line['width'] <= button['x'] + 1, f'속성창 220에서 원본 구간 글과 복사 단추가 겹칩니다: {line} {button}')


STATES = [
    ('inspector-source-focus-14', source_focus_14, [1440], ()), ('inspector-source-tab-15', source_tab_15, [1440], ()),
    ('inspector-source-narrow-16', source_narrow_16, [360], ()), ('inspector-source-error-17', source_error_17, [1440, 1100, 360], ()),
    ('inspector-source-resize-18', source_resize_18, [1440], ()),
]
