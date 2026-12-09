import time
from io import BytesIO

from PIL import Image, ImageChops

from probe_cut_move import center
from probe_drag import build as slotted, hold, lane_y, per_frame, release, shot, version
from probe_editor import doc, open_editor, project
from probe_support import check, check_toast_clear

HEIGHTS = {1440: 900, 1100: 800, 360: 1000}
OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
INSIDE_JS = '''(node) => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5; }'''
FOCUS_JS = '''() => { const at = document.activeElement; const owner = at.closest('[data-cell], [data-cut], .tl-lane'); return { label: at.getAttribute('aria-label') || at.textContent, owner: owner && (owner.dataset.cell || owner.dataset.cut || owner.dataset.track), tag: at.tagName }; }'''
DROP_OVER_JS = '''(id) => { const over = document.querySelector('.slot-empty.cover.over'); const [a, b] = [over, document.querySelector(`[data-cut="${id}"]`)].map((node) => node.getBoundingClientRect()); const style = getComputedStyle(over); return { gap: Math.max(...['left', 'width', 'top', 'height'].map((key) => Math.abs(a[key] - b[key]))), style: style.borderTopStyle, events: style.pointerEvents }; }'''
HOME, SWAPPED = ('k1', 0, 'k2', 120), ('k2', 120, 'k1', 0)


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
    over_cut = page.get_by_role('menu', name='컷', exact=True)
    over_cut.wait_for()
    check(over_cut.get_by_role('menuitem', name='칸 만들기').count() == 0, '컷 위 우클릭에 칸 만들기가 떴습니다')
    page.keyboard.press('Escape')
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
    check('「검기 세 번」만 남고' in dialog.text_content() and '「방패 막기」가 빠져요' in dialog.text_content(), f'남는 이름과 빠지는 이름이 없습니다: {dialog.text_content()}')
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


def cut_by(now, cut_id):
    return next((c for c in now['cuts'] if c['id'] == cut_id), None)


def carry_scene(page, label, cut_id):
    page.locator('.drawer .file-tile', has_text='boss_rush_take03').locator('.thumb').click()
    cut = page.locator(f'[data-cut="{cut_id}"]')
    cut.scroll_into_view_if_needed()
    page.locator('.src-panel .scene-tile', has_text=label).locator('.thumb').hover()
    page.mouse.down()
    over = center(cut)
    page.mouse.move(over[0] - 6, over[1], steps=8)
    page.mouse.move(over[0], over[1], steps=4)
    page.locator('.slot-empty.cover.over').wait_for()
    look = page.evaluate(DROP_OVER_JS, cut_id)
    check(look['gap'] <= 1 and look['style'] == 'dashed' and look['events'] == 'none', f'바꿀 컷 위 놓기 강조가 컷을 덮지 않습니다: {look}')
    check(page.evaluate(OVERFLOW_JS), '놓기 강조 중에 화면이 가로로 넘칩니다')


def filled(env, ctx, page, name):
    return build(env, ctx, page, name, cells=[('k', 2, 60, 150)], cuts=[('c_old', 2, 60, 150, 'k'), ('c_a', 1, 0, 180, None)])


def places(now):
    return (cut_by(now, 'c1')['cell_id'], cut_by(now, 'c1')['seq_in'], cut_by(now, 'c2')['cell_id'], cut_by(now, 'c2')['seq_in'])


def hold_swap(page):
    hold(page, center(page.locator('[data-cut="c1"] .clip-body')), center(page.locator('[data-cut="c2"] .clip-body')))
    page.locator('.clip-ghost').wait_for()
    check(page.locator('.clip-ghost.blocked').count() == 0, '맞바꾸기 유령이 막힘 모양입니다')


def replace(env, page, ctx):
    target = filled(env, ctx, page, '찬 칸 컷 바꾸기')
    scene = env.library()['scenes'][2]
    open_editor(env, page, target)
    for width in (1100, 360, ctx['width']):
        page.set_viewport_size({'width': width, 'height': HEIGHTS[width]})
        page.wait_for_timeout(300)
        check(page.evaluate(OVERFLOW_JS), f'{width}에서 가로 넘침이 있습니다')
    made = drop_on(env, page, target, scene['label'], 'c_old', 'c_a', ctx)
    check((made['cell_id'], made['scene'], made['seq_in'], made['seq_out']) == ('k', scene['id'], 60, 150), f'같은 칸에 그 씬의 새 컷이 아닙니다: {made}')
    page.locator(f'[data-cut="{made["id"]}"].on').wait_for()
    check(page.locator('.slot-empty.cover').count() == 0 and page.evaluate(OVERFLOW_JS), '놓은 뒤 놓기 강조가 남았거나 가로로 넘칩니다')
    shot(page, ctx, 'replaced')
    open_editor(env, page, target)
    page.locator(f'[data-cut="{made["id"]}"]').wait_for()
    check(page.locator('[data-cut="c_old"]').count() == 0, '새로 불러온 화면에 옛 컷이 남았습니다')
    page.keyboard.press('Control+z')
    now = wait_doc(env, page, target, lambda d: cut_by(d, 'c_old') is not None, 'Ctrl+Z 한 번에 옛 컷 복원')
    check(sorted(c['id'] for c in now['cuts']) == ['c_a', 'c_old'] and cut_by(now, 'c_old')['cell_id'] == 'k', f'옛 컷만 돌아오지 않았습니다: {now["cuts"]}')


def swap(env, page, ctx):
    target = build(env, ctx, page, '칸 컷 맞바꾸기', cells=[('k1', 2, 0, 90), ('k2', 2, 120, 210)], cuts=[('c1', 2, 0, 90, 'k1'), ('c2', 2, 120, 210, 'k2'), ('c_a', 1, 0, 180, None)])
    open_editor(env, page, target)
    before = version(env, target)
    hold_swap(page)
    page.keyboard.press('Escape')
    page.locator('.clip-ghost').wait_for(state='detached')
    release(page)
    page.wait_for_timeout(500)
    check(version(env, target) == before and places(doc(env, target)) == HOME, 'Esc로 취소한 맞바꾸기가 문서를 바꿨습니다')
    hold_swap(page)
    shot(page, ctx, 'holding')
    release(page)
    now = wait_doc(env, page, target, lambda d: places(d) == SWAPPED, '두 칸 컷 맞바꾸기')
    check(len(now['cuts']) == 3, f'컷 수가 바뀌었습니다: {now["cuts"]}')
    page.wait_for_function('() => document.activeElement.closest(\'[data-cut="c1"]\')')
    shot(page, ctx, 'swapped')
    page.locator('[data-cut="c2"] .clip-body').press('Tab')
    check(page.evaluate(FOCUS_JS)['owner'] == 'c1', f'맞바꾼 뒤 Tab 순서가 화면 순서를 따르지 않습니다: {page.evaluate(FOCUS_JS)}')
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: places(d) == HOME, 'Ctrl+Z 한 번에 원래 자리')


def bar_focus_14(env, page, ctx):
    target = slotted(env, ctx, '찬 마디 바꾸기와 초점', True, [('c_a', 1, 1, (0, 4)), ('c_b', 0, 1, (4, 8))])
    scene = env.library()['scenes'][2]
    open_editor(env, page, target)
    made = drop_on(env, page, target, scene['label'], 'c_a', 'c_b')
    check((made['slot'], made['scene']) == ({'from_marker': 0, 'to_marker': 4}, scene['id']), f'같은 마디의 새 컷이 아닙니다: {made}')
    check(page.evaluate('() => Boolean(document.activeElement.closest(".src-panel"))'), f'놓은 뒤 초점이 끌어 온 씬에 있지 않습니다: {page.evaluate(FOCUS_JS)}')
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: cut_by(d, 'c_a') is not None, '마디 교체 되돌리기')
    hold(page, center(page.locator('[data-cut="c_a"] .clip-body')), center(page.locator('[data-cut="c_b"] .clip-body')))
    release(page)
    wait_doc(env, page, target, lambda d: (cut_by(d, 'c_a')['slot']['from_marker'], cut_by(d, 'c_b')['slot']['from_marker']) == (4, 0), '마디 컷 맞바꾸기')
    page.wait_for_function('() => document.activeElement.closest(\'[data-cut="c_a"]\')')
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: (cut_by(d, 'c_a')['slot']['from_marker'], cut_by(d, 'c_b')['slot']['from_marker']) == (0, 4), '마디 맞바꾸기 되돌리기')


def replace_failed_17(env, page, ctx):
    target = filled(env, ctx, page, '교체 저장 실패')
    open_editor(env, page, target)
    before = version(env, target)
    held = []
    page.route('**/batch', lambda route: held.append(route))
    carry_scene(page, env.library()['scenes'][2]['label'], 'c_old')
    with page.expect_request('**/batch'):
        page.mouse.up()
    page.locator('[data-cut="c_old"]').wait_for(state='detached')
    held[0].fulfill(status=500, content_type='application/json', body='{}')
    page.unroute('**/batch')
    page.locator('.toast', has_text='저장하지 못해 되돌렸어요').wait_for()
    page.locator('[data-cut="c_old"]').wait_for()
    check(page.locator('.clip.cut').count() == 2 and version(env, target) == before, '실패한 교체가 되돌려지지 않았습니다')
    check_toast_clear(page, ['.transport button'], '교체 저장 실패')
    shot(page, ctx, 'reverted')
    long = build(env, ctx, page, '짧은 원본으로 바꾸기', cells=[('k', 2, 0, 480)], cuts=[('c_old', 2, 0, 480, 'k')])
    open_editor(env, page, long)
    kept = version(env, long)
    carry_scene(page, '쓰러짐', 'c_old')
    page.mouse.up()
    page.get_by_text('원본이 칸보다 짧아요').wait_for()
    shot(page, ctx, 'short')
    check(version(env, long) == kept and page.locator('[data-cut="c_old"]').count() == 1, '짧은 원본으로 컷이 바뀌었습니다')


def drop_on(env, page, target, label, old, keep, ctx=None):
    carry_scene(page, label, old)
    if ctx:
        shot(page, ctx, 'over')
    page.mouse.up()
    now = wait_doc(env, page, target, lambda d: cut_by(d, old) is None, f'{old} 자리에 {label} 놓기')
    check(len(now['cuts']) == 2, f'컷 수가 바뀌었습니다: {now["cuts"]}')
    return next(c for c in now['cuts'] if c['id'] != keep)


def top_edge(page, cut_id):
    box = page.locator(f'[data-cut="{cut_id}"].on').bounding_box()
    return Image.open(BytesIO(page.screenshot(clip={'x': box['x'] + 14, 'y': box['y'], 'width': box['width'] - 28, 'height': 1}, scale='css'))).convert('RGB')


def differs(a, b):
    return sum(max(pixel) > 40 for pixel in ImageChops.difference(a, b).getdata()) / a.width


def reselect(env, page, ctx):
    scenes = env.library()['scenes']
    for kind, old, keep in (('cell', 'c_old', 'c_a'), ('bar', 'c_a', 'c_b')):
        target = filled(env, ctx, page, '고른 칸 다시 바꾸기') if kind == 'cell' else slotted(env, ctx, '고른 마디 다시 바꾸기', True, [('c_a', 1, 1, (0, 4)), ('c_b', 0, 1, (4, 8))])
        open_editor(env, page, target)
        made = drop_on(env, page, target, scenes[2]['label'], old, keep)
        idle = top_edge(page, made['id'])
        for leave, act in (('컷 밖으로 나감', lambda: page.mouse.move(0, 0, steps=4)), ('끌기 취소', lambda: page.keyboard.press('Escape'))):
            carry_scene(page, scenes[3]['label'], made['id'])
            seen = differs(idle, top_edge(page, made['id']))
            shot(page, ctx, f'{kind}-over')
            check(seen > 0.2, f'{kind}: 고른 컷 위 놓기 강조가 고른 테두리에 가려집니다 (바뀐 테두리 화소 {seen:.2f})')
            act()
            page.locator('.slot-empty.cover').wait_for(state='detached')
            check(differs(idle, top_edge(page, made['id'])) == 0, f'{kind} {leave}: 고른 테두리가 돌아오지 않습니다')
            page.mouse.up()
        again = drop_on(env, page, target, scenes[3]['label'], made['id'], keep)
        check(differs(idle, top_edge(page, again['id'])) == 0, f'{kind}: 놓은 뒤 새 컷이 고른 실선 테두리가 아닙니다')
        shot(page, ctx, f'{kind}-replaced')


STACKED = ({'rule': 'overlap', 'selector': '.cell-box > .cell-body', 'why': '빈 칸 전체가 고르기 단추이고 가운데 + 단추를 그 위에 의도해 얹습니다'},)
SAVE_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '저장 실패 되돌림을 보이려고 일부러 만든 500 응답'},
               *({'rule': rule, 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 아래 판을 덮는 것은 의도한 겹침'} for rule in ('overlap', 'contrast')))
STATES = [
    ('cell-create', create, [1440, 360], STACKED),
    ('cell-resize', resize, [1440], STACKED),
    ('cell-bound-resize', bound_resize, [1440], ()),
    ('cell-inspector', inspector, [1440], STACKED),
    ('cell-split-drop', split_drop, [1440], STACKED),
    ('cell-move-into', move_into, [1440], STACKED),
    ('cell-merge-warn', merge_warn, [1440, 360], ()),
    ('beat-match', beat_match, [1440], STACKED),
    ('cell-short', short_source, [1440], STACKED),
    ('cell-replace', replace, [1440], ()),
    ('cell-replace-reselect', reselect, [1440, 360], ()),
    ('cell-swap', swap, [1440], ()),
    ('cell-replace-focus-14', bar_focus_14, [1440], ()),
    ('cell-swap-keys-15', swap, [1440], ()),
    ('cell-replace-narrow-16', replace, [360], ()),
    ('cell-replace-failed-17', replace_failed_17, [1440], SAVE_FAILED),
    ('cell-replace-resize-18', replace, [1440], ()),
]
