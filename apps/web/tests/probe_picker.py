import io

from PIL import Image

from probe_library import SCOPE_NAMES, open_scope
from probe_support import category_button, category_option, check, check_opens_in_window, pick_category

FADE = 28
SEVENTH = sorted(SCOPE_NAMES)[6]
FIRST = sorted(SCOPE_NAMES)[0]
LAST = sorted(SCOPE_NAMES)[-1]
ROW_JS = '''el => {
  const list = el.closest('[role=listbox]');
  const top = list.getBoundingClientRect().top + list.clientTop;
  const box = el.getBoundingClientRect();
  return {top: box.top - top, bottom: top + list.clientHeight - box.bottom,
          above: list.scrollTop > 1, below: list.scrollTop + list.clientHeight < list.scrollHeight - 1};
}'''
EDGE_JS = '''(list, [side, fade]) => {
  const top = list.getBoundingClientRect().top + list.clientTop;
  return [...list.querySelectorAll('[role=option]')].findIndex((option) => {
    const box = option.querySelector('.grow').getBoundingClientRect();
    const middle = box.top + box.height / 2 - top;
    return side === 'up' ? middle > 0 && middle < fade : middle > list.clientHeight - fade && middle < list.clientHeight;
  });
}'''
MARKS_JS = 'el => [el.hasAttribute("data-up"), el.hasAttribute("data-down")]'


def open_list(env, page, name, width=1440, height=900):
    page.set_viewport_size({'width': width, 'height': height})
    ids = env.scope_server()[1]
    side = open_scope(env, page, f'?scope={ids[name]}')[2]
    category_button(side).click()
    return side.get_by_role('listbox', name='대분류')


def open_new_project(env, page, name):
    server = env.scope_server()[0]
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.goto(f'{server.url}/')
    page.get_by_role('button', name='새 프로젝트').click()
    dialog = page.get_by_role('dialog', name='새 프로젝트')
    pick_category(dialog, name)
    category_button(dialog).click()
    return dialog.get_by_role('listbox', name='대분류')


def seventh_lists(env, page):
    for width, height in [(1440, 900), (390, 844)]:
        yield f'{width} 범위', open_list(env, page, SEVENTH, width, height)
    yield '새 프로젝트 창', open_new_project(env, page, SEVENTH)


def center(env, page, ctx):
    for what, listbox in seventh_lists(env, page):
        row = category_option(listbox, SEVENTH).evaluate(ROW_JS)
        check(row['top'] >= FADE and row['bottom'] >= FADE, f'{what}: 고른 줄이 목록 위아래 끝에서 {FADE}px 안에 있습니다: {row}')
        check(abs(row['top'] - row['bottom']) <= 44, f'{what}: 고른 줄이 가운데쯤이 아닙니다: {row}')


def wait_marks(page, listbox, expected, what):
    page.wait_for_timeout(200)
    got = listbox.evaluate(MARKS_JS)
    check(got == expected, f'{what}: 가려진 쪽 표시(위, 아래)가 {expected}가 아닙니다: {got}')


def marks(env, page, ctx):
    for what, listbox in seventh_lists(env, page):
        wait_marks(page, listbox, [True, True], f'{what} 일곱째')
    listbox = open_list(env, page, FIRST)
    wait_marks(page, listbox, [False, True], '첫째를 고름')
    check(listbox.evaluate('el => el.scrollTop') == 0, '첫째를 골랐는데 맨 위에서 열리지 않습니다')
    listbox = open_list(env, page, LAST)
    wait_marks(page, listbox, [True, False], '마지막을 고름')
    check(listbox.evaluate('el => el.scrollHeight - el.clientHeight - el.scrollTop') <= 1, '마지막을 골랐는데 맨 아래에서 열리지 않습니다')
    listbox = open_list(env, page, SEVENTH)
    listbox.evaluate('el => { el.scrollTop = el.scrollHeight; }')
    wait_marks(page, listbox, [True, False], '아래 끝까지 스크롤')
    listbox.evaluate('el => { el.scrollTop = 0; }')
    wait_marks(page, listbox, [False, True], '위 끝까지 스크롤')


def label_pixels(page, listbox, option):
    label = option.locator('.grow').bounding_box()
    frame = listbox.bounding_box()
    top = max(label['y'], frame['y'] + 1)
    bottom = min(label['y'] + label['height'], frame['y'] + frame['height'] - 1)
    shot = page.screenshot(clip={'x': label['x'], 'y': top, 'width': label['width'], 'height': bottom - top})
    return Image.open(io.BytesIO(shot)).convert('RGB')


def ink(page, listbox, option):
    return max(label_pixels(page, listbox, option).getdata(), key=sum)


def fade(env, page, ctx):
    listbox = open_list(env, page, SEVENTH)
    options = listbox.get_by_role('option')
    page.mouse.move(0, 0)
    page.wait_for_timeout(200)
    clear = sum(ink(page, listbox, options.nth(4)))
    for side in ('up', 'down'):
        index = listbox.evaluate(EDGE_JS, [side, FADE])
        check(index >= 0, f'{side} 끝에 걸친 줄이 없습니다')
        faded = sum(ink(page, listbox, options.nth(index)))
        check(faded <= clear - 90, f'{side} 끝 줄 글자가 선명한 줄보다 어둡지 않습니다: 끝 {faded}, 선명 {clear}')


def chosen(env, page, ctx):
    listbox = open_list(env, page, SEVENTH)
    options = listbox.get_by_role('option')
    selected = category_option(listbox, SEVENTH)
    page.keyboard.press('ArrowDown')
    options.nth(4).hover()
    page.wait_for_timeout(200)
    picked, hovered, keyed = (ink(page, listbox, option) for option in (selected, options.nth(4), options.nth(7)))
    differ = lambda a, b: sum(abs(x - y) for x, y in zip(a, b))
    check(differ(picked, hovered) >= 60, f'고른 줄과 올린 줄의 글자 색이 같습니다: {picked} / {hovered}')
    check(differ(picked, keyed) >= 60, f'고른 줄과 초점 줄의 글자 색이 같습니다: {picked} / {keyed}')
    weights = listbox.locator('.grow').evaluate_all('els => els.map(el => Number(getComputedStyle(el).fontWeight))')
    check([index for index, weight in enumerate(weights) if weight != min(weights)] == [6], f'고른 줄만 굵지 않습니다: {weights}')
    ends = listbox.locator('.picker-n').evaluate_all('els => els.map(el => el.getBoundingClientRect().right)')
    check(max(ends) - min(ends) <= 1, f'수 칸 끝선이 어긋납니다: {ends}')


def walk(page, listbox, key, count):
    for step in range(1, count + 1):
        page.keyboard.press(key)
        page.wait_for_timeout(50)
        row = listbox.locator('[role=option]:focus').evaluate(ROW_JS)
        check((not row['above'] or row['top'] >= FADE - 0.5) and (not row['below'] or row['bottom'] >= FADE - 0.5),
              f'{key} {step}번 뒤 초점 줄이 흐린 부분에 걸립니다: {row}')


def arrows(env, page, ctx):
    walk(page, open_list(env, page, FIRST), 'ArrowDown', 8)
    walk(page, open_list(env, page, LAST), 'ArrowUp', 8)
    walk(page, open_list(env, page, SEVENTH), 'ArrowDown', 5)


def document_still(env, page, ctx):
    page.set_viewport_size({'width': 390, 'height': 844})
    ids = env.scope_server()[1]
    side = open_scope(env, page, f'?scope={ids[SEVENTH]}')[2]
    button = category_button(side)
    box = button.bounding_box()
    page.set_viewport_size({'width': 390, 'height': int(box['y'] + box['height']) + 250})
    page.evaluate('() => window.scrollTo(0, 0)')
    check(page.evaluate('() => document.documentElement.scrollHeight > innerHeight'), '문서가 스크롤될 만큼 길지 않습니다')
    button.click()
    listbox = side.get_by_role('listbox', name='대분류')
    listbox.wait_for()
    page.wait_for_timeout(200)
    moved = page.evaluate('() => scrollY')
    box = listbox.bounding_box()
    height = page.viewport_size['height']
    check(box['y'] >= -0.5 and box['y'] + box['height'] <= height + 0.5, f'390 낮은 창: 펼친 목록이 창 밖입니다: {box["y"]}~{box["y"] + box["height"]}, 창 {height}')
    overflow = box['y'] + box['height'] + moved - height
    check(moved <= overflow + 1, f'390 낮은 창: 목록이 넘친 {overflow}px보다 많이 {moved}px 움직입니다')
    page.keyboard.press('Escape')
    for width, height in [(390, 844), (1440, 900)]:
        page.set_viewport_size({'width': width, 'height': height})
        check_opens_in_window(page, button, listbox, f'{width} 라이브러리 범위', True)


STATES = [
    ('library-scope-center', center), ('library-scope-marks', marks), ('library-scope-fade', fade),
    ('library-scope-chosen', chosen), ('library-scope-arrows', arrows), ('library-scope-document', document_still),
]
