import time

from probe_cut_move import center
from probe_drag import hold, lane_y, per_frame, release, shot, version
from probe_editor import doc, open_editor, project
from probe_support import check, json_route

HEIGHTS = {1440: 900, 1100: 800, 360: 1000}
OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
INSIDE_JS = '''(node) => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5; }'''
FOCUS_JS = '''() => { const at = document.activeElement; const owner = at.closest('[data-cell], [data-cut], .tl-lane'); return { label: at.getAttribute('aria-label') || at.textContent, owner: owner && (owner.dataset.cell || owner.dataset.cut || owner.dataset.track), tag: at.tagName }; }'''


def build(env, ctx, page, name, grid=False, cells=(), cuts=()):
    page.set_viewport_size({'width': ctx['width'], 'height': HEIGHTS[ctx['width']]})
    lib = env.library()
    target = project(env, ctx, name, grid=grid)
    fps = doc(env, target)['sequence']['fps']
    ops = [{'op': 'cell.add', 'args': {'id': cell_id, 'track': track, 'seq_in': start, 'seq_out': end}} for cell_id, track, start, end in cells]
    for cut_id, track, start, end, cell_id in cuts:
        if cell_id:
            ops.append({'op': 'cut.add_from_scene', 'args': {'id': cut_id, 'scene_id': lib['scenes'][len(ops) % 4]['id'], 'cell_id': cell_id}})
        else:
            length = {'num': (end - start) * fps['den'], 'den': fps['num']}
            ops.append({'op': 'cut.add', 'args': {'id': cut_id, 'media': lib['ready']['id'], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': length, 'seq_in': start, 'track': track}})
    if ops:
        env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version(env, target), 'batch_id': f'cells-{time.time_ns()}', 'ops': ops})
    return target


def wait_doc(env, page, target, ok, what):
    for _ in range(40):
        now = doc(env, target)
        if ok(now):
            page.wait_for_function('(text) => document.querySelector(".saved")?.textContent.trim() === text', arg=f'판 {version(env, target)}')
            return now
        page.wait_for_timeout(150)
    raise AssertionError(f'{what}: cells={now.get("cells")} cuts={[(c["id"], c["track"], c["seq_in"], c["seq_out"], c.get("cell_id")) for c in now["cuts"]]}')


def spans(now, track):
    return sorted((c['seq_in'], c['seq_out']) for c in now['cells'] if c['track'] == track)


def cell_by(now, cell_id):
    return next(c for c in now['cells'] if c['id'] == cell_id)


def x_of(page, now, cut_id, frame):
    cut = next(c for c in now['cuts'] if c['id'] == cut_id)
    return page.locator('.tl-canvas').bounding_box()['x'] + frame * per_frame(page, cut)


def box_of(page, cell_id):
    return page.locator(f'[data-cell="{cell_id}"]')


def grab(page, now, handle, start, to):
    cut = now['cuts'][0]
    at = center(handle)
    hold(page, at, (at[0] + (to - start) * per_frame(page, cut), at[1]))


def pick_cell(page, cell_id):
    box_of(page, cell_id).locator('.cell-body').click(position={'x': 4, 'y': 4})
    page.get_by_role('complementary', name='고른 칸').wait_for()


def menu_item(page, menu, item):
    return page.get_by_role('menu', name=menu, exact=True).get_by_role('menuitem', name=item)


def right_click(page, x, y):
    page.mouse.click(x, y, button='right')


def create(env, page, ctx):
    target = build(env, ctx, page, '칸 만들기', cuts=[('c_a', 1, 0, 90, None), ('c_b', 2, 0, 30, None), ('c_c', 2, 60, 90, None)])
    open_editor(env, page, target)
    page.locator('.tl-canvas').scroll_into_view_if_needed()
    now = doc(env, target)
    right_click(page, x_of(page, now, 'c_a', 130), lane_y(page, 2))
    menu = page.get_by_role('menu', name='빈 공간', exact=True)
    menu.wait_for()
    check(page.evaluate(FOCUS_JS)['label'] == '칸 만들기', f'빈 공간 메뉴의 첫 항목에 초점이 없습니다: {page.evaluate(FOCUS_JS)}')
    check(menu.evaluate(INSIDE_JS), '빈 공간 메뉴가 창 밖으로 나갑니다')
    shot(page, ctx, 'lane-menu')
    menu_item(page, '빈 공간', '칸 만들기').click()
    now = wait_doc(env, page, target, lambda d: len(d['cells']) == 1, '칸 만들기')
    made = now['cells'][0]
    one = round(now['sequence']['fps']['num'] / now['sequence']['fps']['den'])
    check(made['track'] == 2 and abs(made['seq_in'] - 130) <= 2 and made['seq_out'] - made['seq_in'] == one, f'V2 빈 곳에 1초 칸이 아닙니다: {made}')
    check(made['origin'] == 'manual', f'손으로 만든 칸이 아닙니다: {made}')
    box_of(page, made['id']).wait_for()
    page.wait_for_function(f'() => document.activeElement.closest(\'[data-cell="{made["id"]}"]\')')
    page.get_by_role('complementary', name='고른 칸').wait_for()
    right_click(page, x_of(page, now, 'c_a', 45), lane_y(page, 2))
    menu_item(page, '빈 공간', '칸 만들기').click()
    now = wait_doc(env, page, target, lambda d: len(d['cells']) == 2, '좁은 틈에 칸 만들기')
    check((30, 60) in spans(now, 2), f'1초보다 좁은 틈이 틈 길이로 줄지 않았습니다: {spans(now, 2)}')
    right_click(page, x_of(page, now, 'c_a', 40), lane_y(page, 1))
    check(page.get_by_role('menu').count() == 0, '컷 위 우클릭에 메뉴가 떴습니다')
    check(page.evaluate(OVERFLOW_JS), '화면이 가로로 넘칩니다')
    shot(page, ctx, 'made')


def resize(env, page, ctx):
    target = build(env, ctx, page, '칸 폭 끌기', cells=[('k', 2, 60, 120)], cuts=[('c_a', 1, 0, 180, None), ('c_n', 2, 240, 300, None)])
    open_editor(env, page, target)
    pick_cell(page, 'k')
    now = doc(env, target)
    grab(page, now, box_of(page, 'k').locator('.edge.out'), 120, 330)
    ghost = page.locator('.clip-ghost').bounding_box()
    check(abs(ghost['x'] + ghost['width'] - x_of(page, now, 'c_a', 240)) <= 2, f'끌기 미리보기가 이웃 컷 앞에서 멈추지 않습니다: {ghost}')
    shot(page, ctx, 'wall')
    release(page)
    now = wait_doc(env, page, target, lambda d: cell_by(d, 'k')['seq_out'] == 240, '이웃 컷 시작에서 멈춰 저장')
    cut = next(c for c in now['cuts'] if c['id'] == 'c_n')
    check((cell_by(now, 'k')['seq_in'], cut['seq_in'], cut['seq_out']) == (60, 240, 300), f'이웃 컷을 덮었습니다: {cell_by(now, "k")} {cut}')
    grab(page, now, box_of(page, 'k').locator('.edge.out'), 240, 182)
    page.locator('.tl-snap-line').wait_for(state='attached')
    shot(page, ctx, 'snap')
    release(page)
    wait_doc(env, page, target, lambda d: cell_by(d, 'k')['seq_out'] == 180, '다른 트랙 컷 끝에 스냅')
    before = version(env, target)
    grab(page, now, box_of(page, 'k').locator('.edge.out'), 180, 140)
    page.keyboard.press('Escape')
    release(page)
    page.wait_for_timeout(500)
    check(version(env, target) == before and page.locator('.clip-ghost').count() == 0, 'Escape로 칸 끌기가 취소되지 않았습니다')
    grab(page, now, box_of(page, 'k').locator('.edge.in'), 60, -60)
    release(page)
    wait_doc(env, page, target, lambda d: cell_by(d, 'k')['seq_in'] == 0, '왼쪽 끝은 0에서 멈춤')


def bound_resize(env, page, ctx):
    target = build(env, ctx, page, '컷 든 칸 폭 끌기', cells=[('k', 2, 60, 120)], cuts=[('c_in', 2, 60, 120, 'k'), ('c_n', 2, 300, 360, None)])
    open_editor(env, page, target)
    page.locator('[data-cut="c_in"] .clip-body').click()
    now = doc(env, target)
    grab(page, now, page.locator('[data-cut="c_in"] .edge.out'), 120, 200)
    release(page)
    now = wait_doc(env, page, target, lambda d: cell_by(d, 'k')['seq_out'] > 190, '컷 든 칸 늘리기')
    cut = next(c for c in now['cuts'] if c['id'] == 'c_in')
    check((cut['seq_in'], cut['seq_out'], cut['cell_id']) == (60, cell_by(now, 'k')['seq_out'], 'k'), f'컷이 칸을 따라 늘지 않았습니다: {cut}')


def inspector(env, page, ctx):
    target = build(env, ctx, page, '칸 속성창', cells=[('k', 2, 60, 120)], cuts=[('c_a', 1, 0, 90, None), ('c_n', 2, 300, 360, None)])
    open_editor(env, page, target)
    pick_cell(page, 'k')
    panel = page.get_by_role('complementary', name='고른 칸')
    length = panel.get_by_label('길이', exact=True)
    check(length.get_attribute('type') == 'text' and length.get_attribute('inputmode') == 'decimal', '길이 입력이 text/decimal이 아닙니다')
    length.fill('2')
    length.press('Enter')
    now = wait_doc(env, page, target, lambda d: cell_by(d, 'k')['seq_out'] == 180, '길이 2초')
    check(cell_by(now, 'k')['seq_in'] == 60, f'시작이 바뀌었습니다: {now["cells"]}')
    shot(page, ctx, 'length')
    length.fill('30')
    length.press('Enter')
    wait_doc(env, page, target, lambda d: cell_by(d, 'k')['seq_out'] == 300, '길이는 이웃 컷에서 멈춤')
    page.wait_for_function('() => Number(document.querySelector(\'input[aria-label="길이"]\').value) < 5')
    start = panel.get_by_label('시작', exact=True)
    start.fill('0.5')
    start.press('Tab')
    wait_doc(env, page, target, lambda d: cell_by(d, 'k')['seq_in'] == 30, '시작 0.5초')
    end = panel.get_by_label('끝', exact=True)
    end.fill('3')
    end.press('Enter')
    wait_doc(env, page, target, lambda d: cell_by(d, 'k')['seq_out'] == 180, '끝 3초')
    before = version(env, target)
    end.fill('글')
    end.press('Enter')
    page.wait_for_timeout(400)
    check(version(env, target) == before and end.input_value() == '3', f'숫자가 아닌 값이 저장되었습니다: {end.input_value()}')
    panel.get_by_role('button', name='2칸으로 나누기').click()
    wait_doc(env, page, target, lambda d: spans(d, 2) == [(30, 105), (105, 180)], '속성창 나누기')
    panel.get_by_role('button', name='옆 칸과 합치기').click()
    wait_doc(env, page, target, lambda d: spans(d, 2) == [(30, 180)], '속성창 합치기')
    check(page.get_by_role('dialog').count() == 0, '빈 칸 합치기에 경고가 떴습니다')
    panel.get_by_role('button', name='칸 지우기').click()
    wait_doc(env, page, target, lambda d: d['cells'] == [], '속성창 지우기')


def split_drop(env, page, ctx):
    target = build(env, ctx, page, '칸 나누고 넣기', cells=[('k', 2, 120, 300)], cuts=[('c_a', 1, 0, 90, None), ('c_b', 2, 0, 90, None)])
    open_editor(env, page, target)
    box_of(page, 'k').click(button='right', position={'x': 8, 'y': 8})
    menu = page.get_by_role('menu', name='칸', exact=True)
    menu.wait_for()
    check(menu.evaluate(INSIDE_JS), '칸 메뉴가 창 밖으로 나갑니다')
    check(menu.get_by_role('menuitem', name='옆 칸과 합치기').count() == 0, '옆 칸이 없는데 합치기가 보입니다')
    shot(page, ctx, 'menu')
    menu_item(page, '칸', '3칸으로 나누기').click()
    now = wait_doc(env, page, target, lambda d: spans(d, 2) == [(120, 180), (180, 240), (240, 300)], '3등분')
    second = next(c for c in now['cells'] if c['seq_in'] == 180)
    page.locator('.drawer .file-tile', has_text='boss_rush_take03').locator('.thumb').click()
    page.locator('.src-panel .scene-tile', has_text='보스 돌진').locator('.thumb').drag_to(box_of(page, second['id']))
    now = wait_doc(env, page, target, lambda d: len(d['cuts']) == 3, '둘째 칸에 씬 놓기')
    cut = next(c for c in now['cuts'] if c['id'] not in ('c_a', 'c_b'))
    check((cut['cell_id'], cut['track'], cut['seq_in'], cut['seq_out']) == (second['id'], 2, 180, 240), f'둘째 칸에 맞춘 컷이 아닙니다: {cut}')
    check(cut['scene'] == env.library()['scenes'][1]['id'], '끌어 넣은 씬이 아닙니다')
    shot(page, ctx, 'dropped')


def move_into(env, page, ctx):
    target = build(env, ctx, page, '컷을 칸에 놓기', cells=[('k', 2, 200, 260)], cuts=[('c_a', 1, 0, 90, None), ('c_b', 2, 0, 90, None)])
    open_editor(env, page, target)
    start = center(page.locator('[data-cut="c_a"] .clip-body'))
    now = doc(env, target)
    hold(page, start, (x_of(page, now, 'c_a', 230), lane_y(page, 2)))
    release(page)
    now = wait_doc(env, page, target, lambda d: next(c for c in d['cuts'] if c['id'] == 'c_a').get('cell_id') == 'k', '컷을 빈 칸에 놓기')
    cut = next(c for c in now['cuts'] if c['id'] == 'c_a')
    check((cut['track'], cut['seq_in'], cut['seq_out']) == (2, 200, 260), f'칸에 맞지 않습니다: {cut}')
    page.locator('[data-cut="c_a"] .clip-body').click()
    page.keyboard.press('Control+ArrowRight')
    now = wait_doc(env, page, target, lambda d: next(c for c in d['cuts'] if c['id'] == 'c_a')['seq_in'] == 201, '1프레임 옮기기')
    check(now['cells'] == [] and not next(c for c in now['cuts'] if c['id'] == 'c_a').get('cell_id'), f'벗어난 자리에 겹친 칸이 남았습니다: {now["cells"]}')
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: spans(d, 2) == [(200, 260)] and next(c for c in d['cuts'] if c['id'] == 'c_a').get('cell_id') == 'k', '되돌리면 칸이 돌아옴')


def merge_warn(env, page, ctx):
    target = build(env, ctx, page, '칸 합치기', cells=[('k1', 2, 0, 60), ('k2', 2, 60, 120)], cuts=[('c1', 2, 0, 60, 'k1'), ('c2', 2, 60, 120, 'k2'), ('c_a', 1, 0, 90, None)])
    open_editor(env, page, target)
    before = version(env, target)
    body = page.locator('[data-cut="c1"] .clip-body')

    def ask():
        body.click(button='right')
        menu_item(page, '칸', '옆 칸과 합치기').click()
        dialog = page.get_by_role('dialog', name='칸 합치기')
        dialog.wait_for()
        return dialog

    dialog = ask()
    check('1개' in dialog.inner_text(), f'빠지는 항목 수가 없습니다: {dialog.inner_text()}')
    check(page.evaluate(FOCUS_JS)['label'] == '취소', f'취소에 초점이 없습니다: {page.evaluate(FOCUS_JS)}')
    check(dialog.evaluate(INSIDE_JS) and page.evaluate(OVERFLOW_JS), '경고 창이 화면 밖으로 나갑니다')
    shot(page, ctx, 'warn')
    dialog.get_by_role('button', name='취소').click()
    dialog.wait_for(state='detached')
    check(page.evaluate(FOCUS_JS)['owner'] == 'c1', f'취소 뒤 초점이 연 곳으로 돌아오지 않습니다: {page.evaluate(FOCUS_JS)}')
    dialog = ask()
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')
    dialog = ask()
    page.mouse.click(2, 2)
    dialog.wait_for(state='detached')
    page.wait_for_timeout(300)
    check(version(env, target) == before, '취소했는데 문서가 바뀌었습니다')
    ask().get_by_role('button', name='합치기').click()
    now = wait_doc(env, page, target, lambda d: len(d['cells']) == 1, '합치기')
    kept = [c for c in now['cuts'] if c['track'] == 2]
    check(spans(now, 2) == [(0, 120)] and [(c['id'], c['seq_out'], c['cell_id']) for c in kept] == [('c1', 120, 'k1')], f'첫 컷이 늘어난 한 칸이 아닙니다: {spans(now, 2)} {kept}')
    page.wait_for_function('() => document.activeElement.closest(\'[data-cut="c1"]\')')
    shot(page, ctx, 'merged')
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: len(d['cells']) == 2 and sorted(c['id'] for c in d['cuts']) == ['c1', 'c2', 'c_a'] and spans(d, 2) == [(0, 60), (60, 120)], 'Ctrl+Z 한 번에 복원')


def beat_match(env, page, ctx):
    target = build(env, ctx, page, '비트 칸 채우기', grid=True, cuts=[('c_off', 1, 40, 100, None)])
    open_editor(env, page, target)
    shot(page, ctx, 'before')
    page.get_by_role('button', name='비트 칸 채우기').click()
    now = wait_doc(env, page, target, lambda d: len(d['cells']) > 2, '비트 칸 채우기')
    cut = now['cuts'][0]
    check(len(now['cuts']) == 1 and (cut['id'], cut['seq_in'], cut['seq_out']) == ('c_off', 40, 100), f'기존 컷이 바뀌었습니다: {now["cuts"]}')
    check(all(c['origin'] == 'beat' and c['track'] == 1 for c in now['cells']), f'비트 칸이 아닙니다: {now["cells"]}')
    check(all(c['seq_out'] <= 40 or c['seq_in'] >= 100 for c in now['cells']), f'컷을 덮은 칸이 있습니다: {now["cells"]}')
    check(any(c['seq_out'] == 40 for c in now['cells']) and any(c['seq_in'] == 100 for c in now['cells']), f'컷 앞뒤 틈이 칸이 되지 않았습니다: {spans(now, 1)}')
    page.locator('[data-cell]').first.wait_for()
    overlapped = page.evaluate('''() => { const last = Math.max(...[...document.querySelectorAll('[data-cell]')].map((n) => n.offsetLeft + n.offsetWidth));
      return [...document.querySelectorAll('[data-slot]')].filter((n) => n.offsetLeft < last - 1).map((n) => n.dataset.slot); }''')
    check(overlapped == [], f'칸과 겹친 가상 마디가 남았습니다: {overlapped}')
    count = len(now['cells'])
    page.get_by_role('button', name='비트 칸 채우기').click()
    page.wait_for_timeout(500)
    check(len(doc(env, target)['cells']) == count, '다시 채우면 칸이 늘어납니다')
    shot(page, ctx, 'filled')
    page.locator('.drawer .file-tile', has_text='boss_rush_take03').locator('.thumb').click()
    tile = page.locator('.src-panel .scene-tile', has_text='보스 돌진').locator('.thumb')
    tile.focus()
    page.keyboard.press('Enter')
    now = wait_doc(env, page, target, lambda d: len(d['cuts']) == 2, '넣기는 첫 빈 칸')
    added = next(c for c in now['cuts'] if c['id'] != 'c_off')
    first = min(now['cells'], key=lambda c: c['seq_in'])
    check((added['cell_id'], added['seq_in'], added['seq_out']) == (first['id'], first['seq_in'], first['seq_out']), f'첫 빈 칸에 들어가지 않았습니다: {added} {first}')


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


def short_source(env, page, ctx):
    target = build(env, ctx, page, '원본보다 긴 칸', cells=[('k', 2, 0, 900)], cuts=[('c_a', 1, 0, 90, None)])
    open_editor(env, page, target)
    before = version(env, target)
    page.locator('.drawer .file-tile', has_text='boss_rush_take03').locator('.thumb').click()
    page.locator('.src-panel .scene-tile', has_text='보스 돌진').locator('.thumb').drag_to(box_of(page, 'k'), target_position={'x': 60, 'y': 8})
    page.get_by_text('원본이 칸보다 짧아요').wait_for()
    shot(page, ctx, 'notice')
    check(version(env, target) == before, '원본이 짧은데 저장했습니다')
    start = center(page.locator('[data-cut="c_a"] .clip-body'))
    box = box_of(page, 'k').bounding_box()
    hold(page, start, (box['x'] + 60, box['y'] + box['height'] / 2))
    page.locator('.clip-ghost.blocked').wait_for()
    shot(page, ctx, 'blocked')
    release(page)
    page.wait_for_timeout(400)
    check(version(env, target) == before, '원본이 짧은 컷을 칸에 저장했습니다')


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
    pick_cell(page, 'k')
    panel = page.get_by_role('complementary', name='고른 칸')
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
    for _ in range(7):
        order.append(page.evaluate(FOCUS_JS)['label'].strip())
        page.keyboard.press('Tab')
    check(order == ['시작', '끝', '길이', '2칸으로 나누기', '3칸으로 나누기', '4칸으로 나누기', '옆 칸과 합치기'], f'속성창 Tab 순서가 화면 순서가 아닙니다: {order}')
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
    page.get_by_text('서버에 저장하지 못했어요').wait_for()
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


ALL = [1440, 1100, 360]
STACKED = ({'rule': 'overlap', 'selector': '.cell-box > .cell-body', 'why': '빈 칸 전체가 고르기 단추이고 가운데 + 단추를 그 위에 의도해 얹습니다'},)
SERVER_500 = ({'rule': 'console-error', 'selector': 'console', 'why': '시험이 의도해 만든 500 응답을 브라우저가 콘솔에 기록합니다'},)
STATES = [
    ('cell-create', create, [1440, 360], STACKED),
    ('cell-resize', resize, [1440], STACKED),
    ('cell-bound-resize', bound_resize, [1440], ()),
    ('cell-inspector', inspector, [1440], STACKED),
    ('cell-split-drop', split_drop, [1440], STACKED),
    ('cell-move-into', move_into, [1440], STACKED),
    ('cell-merge-warn', merge_warn, [1440, 360], ()),
    ('beat-match', beat_match, [1440], STACKED),
    ('cell-keys', keyboard, [1440], STACKED),
    ('cell-empty-lane', empty_lane, [1440], STACKED),
    ('cell-short', short_source, [1440], STACKED),
    ('cell-worker', worker, [1440], ()),
    ('cell-overview', overview, ALL, STACKED),
    ('cell-focus-14', focus_14, [1440], STACKED),
    ('cell-tab-15', tab_15, [1440], STACKED),
    ('cell-error-17', error_17, [1440], STACKED + SERVER_500),
    ('cell-resize-18', resize_18, [1440], STACKED),
]
