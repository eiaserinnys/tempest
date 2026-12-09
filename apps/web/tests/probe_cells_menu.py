from functools import partial

from probe_cells import FOCUS_JS, INSIDE_JS, OVERFLOW_JS, STACKED, box_of, build, menu_item, pick_cell
from probe_drag import shot, version
from probe_editor import doc, open_editor
from probe_support import check

RECT_JS = '(n) => { const r = n.getBoundingClientRect(); return {left: r.left, top: r.top, right: r.right, bottom: r.bottom}; }'
SHOWN_JS = '''(menu) => [...menu.querySelectorAll('[role=menuitem]')].every((item) => { const r = item.getBoundingClientRect(); return menu.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })'''
EMPTY_X_JS = '(lane, y) => { for (let x = Math.max(0, lane.getBoundingClientRect().left) + 4; x < innerWidth; x += 4) if (document.elementFromPoint(x, y) === lane) return x; return null; }'
FOCUSED_JS = '(n) => n === document.activeElement'
ONE_LINE_JS = '(n) => n.getBoundingClientRect().height <= parseFloat(getComputedStyle(n).lineHeight) + 1 && n.scrollWidth <= n.clientWidth'
ONE_LINE_DETAIL_JS = '(n) => [n.textContent, n.getBoundingClientRect().height, getComputedStyle(n).lineHeight, n.scrollWidth, n.clientWidth]'
LONG_NAMES = ('검기 세 번 휘두른 뒤 보스가 크게 물러나는 장면의 두 번째 다시 찍기', '방패 막기에서 반격으로 이어지는 아주 긴 이름의 후보 장면 모음')


def rect(node):
    return node.evaluate(RECT_JS)


def overlaps(a, b):
    return min(a['right'], b['right']) - max(a['left'], b['left']) > 0.5 and min(a['bottom'], b['bottom']) - max(a['top'], b['top']) > 0.5


def stage(env, page, ctx):
    target = build(env, ctx, page, '칸 메뉴 자리', grid=True, cells=[('k_v2', 2, 90, 140), ('k_v2n', 2, 140, 170), ('k_v1', 1, 200, 320)], cuts=[('c_a', 1, 40, 150, None), ('c_b', 2, 220, 280, None)])
    open_editor(env, page, target)
    return target


def opened(page, name):
    menu = page.get_by_role('menu', name=name, exact=True)
    menu.wait_for()
    check(menu.evaluate(INSIDE_JS), f'{name} 메뉴가 창 밖입니다: {rect(menu)}')
    check(menu.evaluate(SHOWN_JS), f'{name} 메뉴 항목이 다른 것에 가립니다: {rect(menu)}')
    check(menu.get_by_role('menuitem').first.evaluate(FOCUSED_JS), f'{name} 메뉴의 첫 초점이 첫 항목이 아닙니다')
    check(page.evaluate(OVERFLOW_JS), f'{name} 메뉴가 가로로 넘칩니다')
    return menu


def dismiss(page, menu):
    page.keyboard.press('Escape')
    menu.wait_for(state='detached')


def plus_of(page, cell_id):
    plus = box_of(page, cell_id).get_by_role('button', name='메뉴')
    plus.scroll_into_view_if_needed()
    return plus


def middle(node):
    box = rect(node)
    return (box['left'] + box['right']) / 2, (box['top'] + box['bottom']) / 2


def menu_plus(env, page, ctx):
    stage(env, page, ctx)
    for cell_id in ('k_v2', 'k_v1'):
        plus = plus_of(page, cell_id)
        plus.click()
        menu = opened(page, '칸')
        check(not overlaps(rect(menu), rect(plus)), f'{cell_id}: 메뉴가 + 단추를 덮습니다: 메뉴 {rect(menu)}, 단추 {rect(plus)}')
        check(not overlaps(rect(menu), rect(box_of(page, cell_id))), f'{cell_id}: 메뉴가 칸을 덮습니다: 메뉴 {rect(menu)}, 칸 {rect(box_of(page, cell_id))}')
        shot(page, ctx, cell_id)
        dismiss(page, menu)
        check(plus.evaluate(FOCUSED_JS), f'{cell_id}: Esc 뒤 초점이 + 단추로 돌아오지 않습니다')


def menu_right(env, page, ctx):
    stage(env, page, ctx)
    for cell_id in ('k_v2', 'k_v1'):
        plus_of(page, cell_id)
        box = rect(box_of(page, cell_id))
        x, y = box['left'] + 8, (box['top'] + box['bottom']) / 2
        page.mouse.click(x, y, button='right')
        menu = opened(page, '칸')
        at = rect(menu)
        check(not (at['left'] < x < at['right'] and at['top'] < y < at['bottom']), f'{cell_id}: 우클릭 메뉴가 누른 점을 덮습니다: 메뉴 {at}, 점 {(x, y)}')
        shot(page, ctx, cell_id)
        dismiss(page, menu)
        check(page.evaluate(FOCUS_JS)['owner'] == cell_id, f'{cell_id}: Esc 뒤 초점이 칸으로 돌아오지 않습니다: {page.evaluate(FOCUS_JS)}')


def menu_reclick(env, page, ctx):
    target = stage(env, page, ctx)
    for cell_id in ('k_v2', 'k_v1'):
        x, y = middle(plus_of(page, cell_id))
        before = version(env, target), doc(env, target)['cells']
        page.mouse.click(x, y)
        page.get_by_role('menu', name='칸', exact=True).wait_for()
        page.mouse.click(x, y)
        page.wait_for_timeout(800)
        check((version(env, target), doc(env, target)['cells']) == before, f'{cell_id}: + 를 다시 누르자 문서가 바뀝니다: 판 {before[0]} -> {version(env, target)}')
        page.keyboard.press('Escape')
        page.get_by_role('menu').wait_for(state='detached')


def menu_keys(env, page, ctx):
    stage(env, page, ctx)
    cases = [
        (box_of(page, 'k_v2').locator('.cell-body'), '칸', 2), (box_of(page, 'k_v1').locator('.cell-body'), '칸', 1),
        (page.locator('[data-cut="c_a"] .clip-body'), '컷', 1), (page.locator('[data-cut="c_b"] .clip-body'), '컷', 2),
    ]
    for opener, name, track in cases:
        opener.focus()
        page.keyboard.press('Shift+F10')
        menu = opened(page, name)
        check(name != '컷' or menu.get_by_role('menuitem', name='칸 만들기').count() == 1, f'V{track} 컷 키보드 메뉴에서 칸 만들기가 사라졌습니다')
        lane = page.locator(f'.tl-lane[data-track="V{track}"]')
        check(not overlaps(rect(menu), rect(lane)), f'V{track} {name}: 메뉴가 트랙 줄을 덮습니다: 메뉴 {rect(menu)}, 줄 {rect(lane)}')
        dismiss(page, menu)
        check(opener.evaluate(FOCUSED_JS), f'V{track} {name}: Esc 뒤 초점이 연 곳으로 돌아오지 않습니다')


def beside(menu, opener_top, opener_bottom):
    return abs(menu['top'] - opener_bottom - 4) <= 1 or abs(menu['bottom'] - opener_top + 4) <= 1


def menu_keep(env, page, ctx):
    stage(env, page, ctx)
    plus = page.locator('.slot-empty:not(.cell-box) > button').first
    plus.scroll_into_view_if_needed()
    plus.click()
    menu = opened(page, '빈 칸')
    opener = rect(plus)
    check(beside(rect(menu), opener['top'], opener['bottom']), f'박자 마디 메뉴가 연 단추에서 떨어졌습니다: 메뉴 {rect(menu)}, 단추 {opener}')
    dismiss(page, menu)
    check(plus.evaluate(FOCUSED_JS), '박자 마디 메뉴를 닫은 뒤 초점이 단추로 돌아오지 않습니다')
    for track in (1, 2):
        lane = page.locator(f'.tl-lane[data-track="V{track}"]')
        lane.scroll_into_view_if_needed()
        y = middle(lane)[1]
        x = lane.evaluate(EMPTY_X_JS, y)
        page.mouse.click(x, y, button='right')
        menu = opened(page, '빈 공간')
        check(abs(rect(menu)['top'] - y - 4) <= 1, f'V{track} 빈 공간 메뉴가 누른 자리 바로 아래가 아닙니다: 메뉴 {rect(menu)}, 점 {(x, y)}')
        page.set_viewport_size({'width': ctx['width'], 'height': page.viewport_size['height'] - 1})
        menu.wait_for(state='detached')


def lane_gap(menu, lane):
    return max(menu['top'] - lane['bottom'], lane['top'] - menu['bottom'])


def menu_hold(env, page, ctx, cell_id, track, picked=None):
    target = stage(env, page, ctx)
    if picked:
        page.locator(f'[data-cut="{picked}"] .clip-body').click()
        page.get_by_role('complementary', name='고른 컷').wait_for()
    plus = plus_of(page, cell_id)
    top = rect(plus)['top']
    x, y = middle(plus)
    before = version(env, target), doc(env, target)['cells']
    page.mouse.click(x, y)
    menu = opened(page, '칸')
    box = box_of(page, cell_id)
    at = rect(menu)
    gap = lane_gap(at, rect(page.locator(f'.tl-lane[data-track="V{track}"]')))
    problems = [text for ok, text in (
        (abs(rect(plus)['top'] - top) <= 1, f'+ 단추가 {rect(plus)["top"] - top:.0f}px 밀립니다'),
        (plus.evaluate(INSIDE_JS) and box.evaluate(INSIDE_JS), f'+ 단추나 칸이 창 밖입니다: 칸 {rect(box)}'),
        (not overlaps(at, rect(plus)) and not overlaps(at, rect(box)), f'메뉴가 + 단추나 칸을 덮습니다: 메뉴 {at}'),
        (abs(gap - 4) <= 1, f'메뉴와 트랙 줄 사이가 {gap:.0f}px 입니다'),
    ) if not ok]
    shot(page, ctx, 'open')
    page.mouse.click(x, y)
    page.wait_for_timeout(800)
    after = version(env, target), doc(env, target)['cells']
    if after != before:
        problems.append(f'같은 자리를 다시 누르자 문서가 바뀝니다: 판 {before[0]} -> {after[0]}')
    shot(page, ctx, 'again')
    check(not problems, f'{cell_id}: ' + ' / '.join(problems))
    menu = opened(page, '칸')
    heading = page.get_by_role('complementary', name='고른 칸').get_by_role('heading').text_content()
    check(heading == f'V{track} 빈 칸', f'속성창 제목이 다릅니다: {heading}')
    dismiss(page, menu)
    check(plus.evaluate(FOCUSED_JS), f'{cell_id}: Esc 뒤 초점이 + 단추로 돌아오지 않습니다')


def merge_dialog(page, cut_id):
    page.locator(f'[data-cut="{cut_id}"] .clip-body').click(button='right')
    menu_item(page, '칸', '옆 칸과 합치기').click()
    dialog = page.get_by_role('dialog', name='칸 합치기')
    dialog.wait_for()
    return dialog


def merge_lines(dialog):
    return [line.text_content() for line in dialog.locator('.merge-names > span').all()]


def merge_stage(env, page, ctx, name):
    target = build(env, ctx, page, name, cells=[('k1', 2, 0, 60), ('k2', 2, 60, 120)], cuts=[('c1', 2, 0, 60, 'k1'), ('c2', 2, 60, 120, 'k2'), ('c_a', 1, 0, 90, None)])
    return target, {c['id']: c['scene'] for c in doc(env, target)['cuts']}


def merge_names(env, page, ctx):
    target, _ = merge_stage(env, page, ctx, '합치기 이름')
    open_editor(env, page, target)
    dialog = merge_dialog(page, 'c1')
    check(merge_lines(dialog) == ['「검기 세 번」만 남고', '「방패 막기」가 빠져요'], f'남는 이름과 빠지는 이름이 없습니다: {dialog.inner_text()}')
    check(page.evaluate(FOCUS_JS)['label'] == '취소', f'취소에 초점이 없습니다: {page.evaluate(FOCUS_JS)}')
    shot(page, ctx, 'short')
    dismiss(page, dialog)


def merge_long(env, page, ctx):
    target, scenes = merge_stage(env, page, ctx, '합치기 긴 이름')
    names = {scenes['c1']: LONG_NAMES[0], scenes['c2']: LONG_NAMES[1]}

    def relabel(route):
        response = route.fetch()
        body = [{**scene, 'label': names.get(scene['id'], scene['label'])} for scene in response.json()]
        route.fulfill(response=response, json=body)

    page.route('**/api/scenes?*', relabel)
    page.route('**/api/media/*/scenes', relabel)
    open_editor(env, page, target)
    dialog = merge_dialog(page, 'c1')
    check(merge_lines(dialog) == [f'「{LONG_NAMES[0]}」만 남고', f'「{LONG_NAMES[1]}」이 빠져요'], f'긴 이름 문장이 다릅니다: {merge_lines(dialog)}')
    shot(page, ctx, 'long')
    for line in dialog.locator('.merge-names > span').all():
        name = line.locator('.ell')
        check(name.evaluate('(n) => n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === "ellipsis" && n.clientWidth > 40'), '긴 이름이 말줄임으로 끊기지 않습니다')
        check(line.evaluate(ONE_LINE_JS), f'이름 줄이 넘치거나 두 줄이 됩니다: {line.evaluate(ONE_LINE_DETAIL_JS)}')
    check(dialog.evaluate('(n) => n.scrollWidth <= n.clientWidth') and dialog.evaluate(INSIDE_JS) and page.evaluate(OVERFLOW_JS), '긴 이름에서 경고 창이 넘칩니다')
    dismiss(page, dialog)


def title(env, page, ctx):
    stage(env, page, ctx)
    for cell_id, track in (('k_v2', 2), ('k_v1', 1)):
        pick_cell(page, cell_id)
        panel = page.get_by_role('complementary', name='고른 칸')
        heading = panel.get_by_role('heading')
        check(heading.text_content() == f'V{track} 빈 칸', f'속성창 제목에 트랙이 없습니다: {heading.text_content()}')
        check(panel.get_by_text('트랙', exact=True).count() == 0, '트랙 줄이 남아 있습니다')
        edges = [heading, panel.locator('dt').first, *panel.get_by_role('button', name='옆 칸과 합치기').all()]
        lefts = {round(rect(node)['left']) for node in edges}
        check(len(lefts) == 1, f'속성창 왼쪽 시작선이 어긋납니다: {lefts}')
        shot(page, ctx, cell_id)


ALL = [1440, 1100, 360]
STATES = [
    ('cell-menu-plus', menu_plus, ALL, STACKED),
    ('cell-menu-right', menu_right, ALL, STACKED),
    ('cell-menu-reclick', menu_reclick, ALL, STACKED),
    ('cell-menu-keys', menu_keys, ALL, STACKED),
    ('cell-menu-hold-v1', partial(menu_hold, cell_id='k_v1', track=1), ALL, STACKED),
    ('cell-menu-hold-v2', partial(menu_hold, cell_id='k_v2', track=2), ALL, STACKED),
    ('cell-menu-hold-cut', partial(menu_hold, cell_id='k_v1', track=1, picked='c_a'), ALL, STACKED),
    ('cell-menu-keep', menu_keep, ALL, STACKED),
    ('cell-merge-names', merge_names, [1440, 360], ()),
    ('cell-merge-long', merge_long, [1440, 360], ()),
    ('cell-title', title, [1440, 360], STACKED),
]
