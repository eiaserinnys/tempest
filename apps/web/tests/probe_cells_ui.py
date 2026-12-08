import time

from probe_cells import FOCUS_JS, INSIDE_JS, OVERFLOW_JS, STACKED, box_of, build, menu_item, pick_cell, right_click, wait_doc, x_of
from probe_drag import lane_y, shot, version
from probe_editor import doc, open_editor
from probe_support import check, json_route

SERVER_500 = ({'rule': 'console-error', 'selector': 'console', 'why': '시험이 의도해 만든 500 응답을 브라우저가 콘솔에 기록합니다'},)


def empty_lane(env, page, ctx):
    target = build(env, ctx, page, '빈 트랙 키보드')
    open_editor(env, page, target)
    lane = page.locator('.tl-lane[data-track="V1"]')
    check(lane.get_attribute('tabindex') == '0', '빈 트랙이 Tab으로 닿지 않습니다')
    lane.focus()
    shot(page, ctx, 'focus')
    page.keyboard.press('Shift+F10')
    page.get_by_role('menu', name='빈 공간', exact=True).wait_for()
    page.keyboard.press('Escape')
    check(page.evaluate(FOCUS_JS)['owner'] == 'V1', f'Esc 뒤 초점이 트랙으로 오지 않습니다: {page.evaluate(FOCUS_JS)}')
    right_click(page, lane.bounding_box()['x'] + 120, lane_y(page, 1))
    menu_item(page, '빈 공간', '칸 만들기').click()
    now = wait_doc(env, page, target, lambda d: len(d['cells']) == 1, 'V1 빈 트랙에 칸 만들기')
    check(now['cells'][0]['track'] == 1, f'V1 칸이 아닙니다: {now["cells"]}')
    check(lane.get_attribute('tabindex') == '-1', '칸이 있는 트랙에 Tab 정지점이 남습니다')


def keyboard(env, page, ctx):
    target = build(env, ctx, page, '칸 키보드', cuts=[('c_a', 1, 0, 90, None), ('c_b', 2, 300, 360, None)])
    open_editor(env, page, target)
    page.locator('[data-cut="c_b"] .clip-body').focus()
    page.keyboard.press('Shift+F10')
    page.get_by_role('menu', name='빈 공간', exact=True).wait_for()
    shot(page, ctx, 'lane')
    page.keyboard.press('Escape')
    check(page.evaluate(FOCUS_JS)['owner'] == 'c_b', f'Esc 뒤 초점이 연 컷으로 오지 않습니다: {page.evaluate(FOCUS_JS)}')
    page.keyboard.press('Shift+F10')
    page.keyboard.press('Enter')
    now = wait_doc(env, page, target, lambda d: len(d['cells']) == 1, '키보드로 칸 만들기')
    made = now['cells'][0]
    page.wait_for_function(f'() => document.activeElement.closest(\'[data-cell="{made["id"]}"]\')')
    page.keyboard.press('Shift+F10')
    menu = page.get_by_role('menu', name='칸', exact=True)
    menu.wait_for()
    first = page.evaluate(FOCUS_JS)['label']
    page.keyboard.press('ArrowDown')
    check(page.evaluate(FOCUS_JS)['label'] != first and first == '이 칸에 맞는 씬 찾기', f'메뉴 방향키 이동이 없습니다: {first}')
    page.keyboard.press('Tab')
    menu.wait_for(state='detached')
    check(page.evaluate(FOCUS_JS)['owner'] == made['id'], f'Tab 뒤 초점이 칸으로 오지 않습니다: {page.evaluate(FOCUS_JS)}')
    box_of(page, made['id']).get_by_role('button', name='메뉴').click()
    menu.wait_for()
    menu_item(page, '칸', '이 칸에 맞는 씬 찾기').click()
    check(page.locator('.drawer').get_by_text('칸에 맞춤').count() == 1, '칸 길이 거름이 없습니다')
    check(page.evaluate(FOCUS_JS)['tag'] == 'INPUT', '씬 찾기 뒤 검색에 초점이 없습니다')
    box_of(page, made['id']).locator('.cell-body').focus()
    page.keyboard.press('Enter')
    page.get_by_role('complementary', name='고른 칸').wait_for()
    page.keyboard.press('Delete')
    wait_doc(env, page, target, lambda d: d['cells'] == [], 'Delete로 칸 지우기')
    box_of(page, made['id']).wait_for(state='detached')
    check(page.evaluate(FOCUS_JS)['owner'] == 'c_b', f'지운 뒤 초점이 이웃으로 가지 않습니다: {page.evaluate(FOCUS_JS)}')
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: len(d['cells']) == 1, '지운 칸 되돌리기')


def worker(env, page, ctx):
    target = build(env, ctx, page, '작업자 칸', grid=True, cells=[('k', 2, 60, 120)], cuts=[('c_a', 1, 0, 90, None)])
    page.route('**/api/me', json_route(200, {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}))
    open_editor(env, page, target)
    check(page.get_by_role('button', name='비트 칸 채우기').count() == 0, '작업자에게 비트 칸 채우기가 보입니다')
    slots = page.locator('.slot-empty[data-slot]')
    slots.first.wait_for()
    added = slots.locator('button').count()
    check(added == 0, f'작업자에게 V1 박자 마디의 + 단추가 {added}개 보입니다')
    pick_cell(page, 'k')
    panel = page.get_by_role('complementary', name='고른 칸')
    check(panel.get_by_role('heading').text_content() == 'V2 빈 칸' and panel.get_by_text('트랙', exact=True).count() == 0, f'작업자 속성창 제목이 다릅니다: {panel.inner_text()}')
    check(all(panel.get_by_label(name, exact=True).is_disabled() for name in ('시작', '끝', '길이')), '작업자가 칸 수치를 고칠 수 있습니다')
    check(panel.get_by_role('button').count() == 0, '작업자에게 칸 단추가 보입니다')
    check(box_of(page, 'k').locator('.edge').count() == 0 and box_of(page, 'k').get_by_role('button', name='메뉴').count() == 0, '작업자에게 손잡이나 메뉴 단추가 보입니다')
    box_of(page, 'k').click(button='right', position={'x': 8, 'y': 8})
    page.locator('.tl-lane[data-track="V2"]').click(button='right', position={'x': 220, 'y': 8})
    page.keyboard.press('Shift+F10')
    check(page.get_by_role('menu').count() == 0, '작업자에게 칸 메뉴가 열립니다')
    page.keyboard.press('Delete')
    page.wait_for_timeout(400)
    check(len(doc(env, target)['cells']) == 1, '작업자가 칸을 지웠습니다')
    shot(page, ctx, 'readonly')


def overview(env, page, ctx):
    target = build(env, ctx, page, '칸 모아 보기', grid=True,
                   cells=[('k_free', 1, 200, 320), ('k_full', 2, 20, 90), ('k_next', 2, 90, 140), ('k_tiny', 2, 150, 156)],
                   cuts=[('c_a', 1, 40, 150, None), ('c_full', 2, 20, 90, 'k_full')])
    open_editor(env, page, target)
    page.wait_for_timeout(600)
    shot(page, ctx, 'timeline')
    check(page.evaluate(OVERFLOW_JS), '화면이 가로로 넘칩니다')
    box_of(page, 'k_next').locator('.cell-body').click(position={'x': 4, 'y': 4}, timeout=5000)
    page.get_by_role('complementary', name='고른 칸').wait_for()
    shot(page, ctx, 'selected')
    box_of(page, 'k_next').click(button='right', position={'x': 6, 'y': 6})
    menu = page.get_by_role('menu', name='칸', exact=True)
    menu.wait_for()
    check(menu.evaluate(INSIDE_JS), '칸 메뉴가 창 밖으로 나갑니다')
    shot(page, ctx, 'menu')
    page.set_viewport_size({'width': ctx['width'], 'height': 760})
    page.wait_for_timeout(300)
    check(page.evaluate(OVERFLOW_JS), '창 크기를 줄이면 가로로 넘칩니다')


def focus_14(env, page, ctx):
    target = build(env, ctx, page, '칸 초점', grid=True, cells=[('k', 2, 60, 300)], cuts=[('c_a', 1, 40, 100, None)])
    open_editor(env, page, target)
    box_of(page, 'k').click(button='right', position={'x': 8, 'y': 8})
    menu_item(page, '칸', '4칸으로 나누기').click()
    wait_doc(env, page, target, lambda d: len(d['cells']) == 4, '4등분')
    check(page.evaluate(FOCUS_JS)['owner'] == 'k', f'나눈 뒤 초점이 첫 칸에 없습니다: {page.evaluate(FOCUS_JS)}')
    box_of(page, 'k').click(button='right', position={'x': 8, 'y': 8})
    menu_item(page, '칸', '옆 칸과 합치기').click()
    wait_doc(env, page, target, lambda d: len(d['cells']) == 3, '메뉴 합치기')
    check(page.evaluate(FOCUS_JS)['owner'] == 'k', f'합친 뒤 초점이 남은 칸에 없습니다: {page.evaluate(FOCUS_JS)}')
    box_of(page, 'k').click(button='right', position={'x': 8, 'y': 8})
    menu_item(page, '칸', '칸 지우기').click()
    wait_doc(env, page, target, lambda d: len(d['cells']) == 2, '메뉴 지우기')
    check(page.evaluate(FOCUS_JS)['tag'] == 'BUTTON', f'지운 뒤 초점이 사라졌습니다: {page.evaluate(FOCUS_JS)}')
    fill = page.get_by_role('button', name='비트 칸 채우기')
    fill.click()
    wait_doc(env, page, target, lambda d: len(d['cells']) > 3, '비트 칸 채우기')
    check(fill.evaluate('(node) => node === document.activeElement'), '채우기 뒤 초점이 단추에 남지 않습니다')


def tab_15(env, page, ctx):
    target = build(env, ctx, page, '칸 Tab', cells=[('k1', 2, 0, 60), ('k2', 2, 60, 120)], cuts=[('c1', 2, 0, 60, 'k1'), ('c2', 2, 60, 120, 'k2'), ('c_a', 1, 0, 90, None), ('c_d', 3, 0, 30, None)])
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version(env, target), 'batch_id': f'free-{time.time_ns()}', 'ops': [
        {'op': 'cell.add', 'args': {'id': 'e1', 'track': 3, 'seq_in': 90, 'seq_out': 210}}, {'op': 'cell.add', 'args': {'id': 'e2', 'track': 3, 'seq_in': 210, 'seq_out': 330}}]})
    open_editor(env, page, target)
    pick_cell(page, 'e1')
    page.get_by_role('complementary', name='고른 칸').get_by_label('시작', exact=True).focus()
    order = []
    for _ in range(12):
        order.append(page.evaluate(FOCUS_JS)['label'].strip())
        page.keyboard.press('Tab')
    check(order == ['시작', '시작 1프레임 더하기', '끝 1프레임 빼기', '끝', '끝 1프레임 더하기', '길이 1프레임 빼기', '길이', '길이 1프레임 더하기', '2칸으로 나누기', '3칸으로 나누기', '4칸으로 나누기', '옆 칸과 합치기'], f'속성창 Tab 순서가 화면 순서가 아닙니다: {order}')
    page.keyboard.press('Escape')
    page.get_by_role('complementary', name='고른 컷').wait_for()
    page.locator('[data-cut="c1"] .clip-body').click(button='right')
    menu_item(page, '칸', '옆 칸과 합치기').click()
    dialog = page.get_by_role('dialog', name='칸 합치기')
    dialog.wait_for()
    page.keyboard.press('Tab')
    check(page.evaluate(FOCUS_JS)['label'] == '합치기', f'대화상자 Tab이 합치기로 가지 않습니다: {page.evaluate(FOCUS_JS)}')
    page.keyboard.press('Shift+Tab')
    check(page.evaluate(FOCUS_JS)['label'] == '취소', f'대화상자 Shift+Tab이 취소로 가지 않습니다: {page.evaluate(FOCUS_JS)}')
    page.keyboard.press('Enter')
    dialog.wait_for(state='detached')
    check(len(doc(env, target)['cells']) == 4, '취소에서 Enter를 눌렀는데 합쳤습니다')


def error_17(env, page, ctx):
    target = build(env, ctx, page, '칸 오류', cells=[('k1', 2, 0, 60), ('k2', 2, 60, 120)], cuts=[('c_a', 1, 0, 90, None)])
    lib = env.library()
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version(env, target), 'batch_id': f'tail-{time.time_ns()}', 'ops': [
        {'op': 'cut.add', 'args': {'id': 'c_tail', 'media': lib['ready']['id'], 'src_in_t': {'num': 109, 'den': 10}, 'src_out_t': {'num': 119, 'den': 10}, 'cell_id': 'k1'}}]})
    open_editor(env, page, target)
    before = version(env, target)
    page.locator('[data-cut="c_tail"] .clip-body').click(button='right')
    menu_item(page, '칸', '옆 칸과 합치기').click()
    page.get_by_text('원본이 칸보다 짧아요').wait_for()
    check(page.get_by_role('dialog').count() == 0 and version(env, target) == before, '원본이 모자란 합치기가 진행되었습니다')
    shot(page, ctx, 'short')
    page.get_by_role('button', name='알림 닫기').click()
    page.route('**/batch', json_route(500, {}))
    right_click(page, x_of(page, doc(env, target), 'c_a', 200), lane_y(page, 2))
    menu_item(page, '빈 공간', '칸 만들기').click()
    page.get_by_text('저장하지 못해 되돌렸어요').wait_for()
    check(version(env, target) == before and page.get_by_role('menu').count() == 0, '실패했는데 문서가 바뀌었거나 메뉴가 남았습니다')
    shot(page, ctx, 'failed')


def resize_18(env, page, ctx):
    target = build(env, ctx, page, '칸 창 크기', cells=[('k', 2, 60, 180)], cuts=[('c_a', 1, 0, 90, None)])
    open_editor(env, page, target)
    pick_cell(page, 'k')
    length = page.get_by_role('complementary', name='고른 칸').get_by_label('길이', exact=True)
    length.fill('1.5')
    page.set_viewport_size({'width': 360, 'height': 900})
    page.wait_for_timeout(300)
    check(length.input_value() == '1.5' and page.evaluate(OVERFLOW_JS), f'창을 줄이면 입력이 사라지거나 넘칩니다: {length.input_value()}')
    page.set_viewport_size({'width': 1440, 'height': 900})
    length.press('Escape')
    box_of(page, 'k').click(button='right', position={'x': 8, 'y': 8})
    menu = page.get_by_role('menu', name='칸', exact=True)
    menu.wait_for()
    page.set_viewport_size({'width': 360, 'height': 900})
    menu.wait_for(state='detached')
    page.locator('[data-cell="k"]').wait_for()
    check(page.evaluate(OVERFLOW_JS), '메뉴를 연 채 창을 줄이면 넘칩니다')


STATES = [
    ('cell-keys', keyboard, [1440], STACKED),
    ('cell-empty-lane', empty_lane, [1440], STACKED),
    ('cell-worker', worker, [1440], ()),
    ('cell-overview', overview, [1440, 1100, 360], STACKED),
    ('cell-focus-14', focus_14, [1440], STACKED),
    ('cell-tab-15', tab_15, [1440], STACKED),
    ('cell-error-17', error_17, [1440], STACKED + SERVER_500),
    ('cell-resize-18', resize_18, [1440], STACKED),
]
