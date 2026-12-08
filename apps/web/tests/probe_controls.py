from probe_audio import clip_of, panel_of
from probe_cells import STACKED, pick_cell
from probe_editor import doc, open_editor, select_cut, settle
from probe_inspector import INSPECTOR_FIT_JS, LAYER_JS, OVERFLOW_JS, SLIP_ROW_JS
from probe_shorts import cut as short_cut, open_shorts, wait_server
from probe_shorts_seed import Shorts
from probe_sound import GAIN_SPY_JS, SAVE_FAILED, heard, sound_project, sounding
from probe_support import check, json_route

FOCUSED_JS = 'el => el === document.activeElement'
SLIDERS_JS = '''() => [...document.querySelectorAll('.insp [role=slider]')].map(el => ({name: el.getAttribute('aria-label'), width: el.getBoundingClientRect().width}))'''
CLIPPED_JS = '''() => [...document.querySelectorAll('.insp input[type=text]')].filter(el => el.scrollWidth > el.clientWidth).map(el => `${el.getAttribute('aria-label')}=${el.value}`)'''
RIGHT_EDGES_JS = '''() => [...document.querySelectorAll('.slide > .input, .time-field .stepper')].filter(el => el.offsetParent).map(el => el.getBoundingClientRect().right)'''
ALIGN_JS = '''(panel) => [...panel.querySelectorAll('input[type=text]')].map(el => [el.getAttribute('aria-label'), getComputedStyle(el).textAlign])'''
STAGE_JS = '''() => { const stage = document.querySelector('.vstage'), knob = stage.querySelector('.knob'), line = stage.querySelector('.center-h');
  return {ox: stage.style.getPropertyValue('--ox'), oy: stage.style.getPropertyValue('--oy'), left: knob.style.left, top: knob.style.top, line: line.style.left}; }'''
PANEL_HEIGHT = {1440: 1200, 360: 1600}
FRAME = 1001 / 60000


def rat(num, den=1):
    return {'num': num, 'den': den}


def synced(env, ctx, name, extra=()):
    media, _ = sounding(env)
    return sound_project(env, ctx, name, media, [
        {'op': 'cut.add', 'args': {'id': 'c_a', 'media': media['id'], 'src_in_t': rat(2), 'src_out_t': rat(4), 'seq_in': 0}},
        {'op': 'audio.add_clip', 'args': {'id': 'a_sync', 'track': 'A1', 'media': media['id'], 'seq_in': 0, 'seq_out': 120, 'src_in_t': rat(2)}},
        {'op': 'cut.add', 'args': {'id': 'c_j', 'media': media['id'], 'src_in_t': rat(5), 'src_out_t': rat(7), 'seq_in': 120}},
        {'op': 'audio.add_clip', 'args': {'id': 'a_j', 'track': 'A2', 'media': media['id'], 'seq_in': 90, 'seq_out': 270, 'src_in_t': rat(9, 2)}},
        {'op': 'cell.add', 'args': {'id': 'cl_empty', 'track': 1, 'seq_in': 300, 'seq_out': 480}},
        *extra,
    ])


def cut_panel(page):
    return page.get_by_role('complementary', name='고른 컷')


def cell_panel(page):
    return page.get_by_role('complementary', name='고른 칸')


def slider(panel, name):
    return panel.get_by_role('slider', name=f'{name} 조절', exact=True)


def box(panel, name):
    return panel.get_by_label(name, exact=True)


def wait_doc(env, page, target, ok, what):
    for _ in range(40):
        now = doc(env, target)
        if ok(now):
            return now
        page.wait_for_timeout(150)
    raise AssertionError(f'{what}: 저장 문서가 바뀌지 않았습니다: {doc(env, target)["cuts"]} {doc(env, target)["audio"]["clips"]}')


def cut_of(now, cut_id='c_a'):
    return next(c for c in now['cuts'] if c['id'] == cut_id)


def clip_level(now, clip_id):
    return next(c for c in now['audio']['clips'] if c['id'] == clip_id)['level_db']


def source_in(now):
    t = cut_of(now)['src_in_t']
    return t['num'] / t['den']


def opened(env, page, name, extra=(), ctx=None):
    target = synced(env, ctx, name, extra)
    open_editor(env, page, target)
    select_cut(page)
    return target


def fits(page, what):
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), f'{what}: 속성창이나 화면이 가로로 넘칩니다')
    thin = [item for item in page.evaluate(SLIDERS_JS) if item['width'] < 48]
    check(not thin, f'{what}: 슬라이더가 너무 좁습니다: {thin}')
    check(not page.evaluate(CLIPPED_JS), f'{what}: 숫자 칸 값이 잘립니다: {page.evaluate(CLIPPED_JS)}')


def panels(env, page, ctx):
    page.set_viewport_size({'width': ctx['width'], 'height': PANEL_HEIGHT[ctx['width']]})
    target = opened(env, page, '속성 패널', ctx=ctx)

    def shot(name, panel):
        panel.wait_for()
        panel.scroll_into_view_if_needed()
        page.mouse.move(0, 0)
        panel.screenshot(path=str(ctx['out'] / f'controls-{name}-{ctx["width"]}.png'))
        edges = page.evaluate(RIGHT_EDGES_JS)
        print('right-edges', name, ctx['width'], edges, flush=True)
        check(max(edges) - min(edges) <= 1, f'{name}: 컨트롤 오른쪽 끝선이 어긋났습니다: {edges}')

    shot('cut', cut_panel(page))
    fits(page, '컷 속성')
    pick_cell(page, 'cl_empty')
    shot('cell', cell_panel(page))
    fits(page, '빈 칸 속성')
    clip_of(page, 'a_sync').click()
    shot('sound', panel_of(page))
    fits(page, '소리 속성')
    short = Shorts(env).project(ctx, '숏츠 속성')
    open_shorts(env, page, short)
    shot('shorts', page.get_by_role('complementary', name='고치기'))
    check(page.evaluate(OVERFLOW_JS), '숏츠 속성: 화면이 가로로 넘칩니다')
    check(doc(env, target)['cuts'][0].get('audio') is None, '패널을 열기만 했는데 컷 소리가 바뀌었습니다')


def volume_sync(env, page, ctx):
    page.add_init_script(GAIN_SPY_JS)
    target = opened(env, page, '동기 소리 음량', ctx=ctx)
    panel = cut_panel(page)
    level = box(panel, '원본 소리 음량')
    check(level.is_enabled(), '동기 소리가 있는 영상 컷의 음량 칸이 막혀 있습니다')
    check(panel.get_by_role('switch', name='원본 소리').count() == 0, '동기 소리가 있는데 원본 소리 스위치가 보입니다')
    check(abs(heard(page) - 1) < 0.01, '0 dB 동기 소리의 미리보기 음량이 원본 크기가 아닙니다')
    knob = slider(panel, '원본 소리 음량')
    knob.focus()
    for _ in range(8):
        page.keyboard.press('ArrowLeft')
    now = wait_doc(env, page, target, lambda d: clip_level(d, 'a_sync') == -8, '키보드로 -8 dB')
    check(cut_of(now).get('audio') is None and clip_level(now, 'a_j') is None, f'동기 소리가 아닌 곳이 바뀌었습니다: {now["cuts"]} {now["audio"]["clips"]}')
    check(level.input_value() == '-8', f'음량 칸이 -8이 아닙니다: {level.input_value()}')
    page.wait_for_timeout(300)
    check(abs(heard(page) - 10 ** (-8 / 20)) < 0.01, '-8 dB가 미리보기 음량에 반영되지 않았습니다')
    select_cut(page, 1)
    slider(panel, '원본 소리 음량').focus()
    page.keyboard.press('Shift+ArrowLeft')
    now = wait_doc(env, page, target, lambda d: clip_level(d, 'a_j') == -10, 'J컷의 동기 소리 -10 dB')
    check(clip_level(now, 'a_sync') == -8, '다른 컷의 동기 소리가 함께 바뀌었습니다')
    clip_of(page, 'a_sync').click()
    check(box(panel_of(page), '음량').input_value() == '-8', f'소리 클립 속성의 음량이 -8이 아닙니다: {box(panel_of(page), "음량").input_value()}')


def slider_keys(env, page, ctx):
    target = opened(env, page, '슬라이더 단축키', ctx=ctx)
    panel = cut_panel(page)
    size = slider(panel, '크기')
    size.focus()
    page.keyboard.press('ArrowRight')
    wait_doc(env, page, target, lambda d: cut_of(d)['motion']['scale'] == 1.01, '오른쪽 화살표 한 단계')
    check(box(panel, '크기').input_value() == '101', f'크기 칸이 101이 아닙니다: {box(panel, "크기").input_value()}')
    page.keyboard.press('Space')
    page.get_by_role('button', name='멈춤').wait_for(timeout=3000)
    check(size.evaluate(FOCUSED_JS), 'Space 뒤 초점이 슬라이더를 떠났습니다')
    page.keyboard.press('Space')
    page.get_by_role('button', name='재생').wait_for(timeout=3000)
    page.keyboard.press('.')
    wait_doc(env, page, target, lambda d: abs(source_in(d) - (2 + FRAME)) < 1e-6, '마침표 한 프레임 슬립')
    settle(page)
    page.keyboard.press(',')
    wait_doc(env, page, target, lambda d: abs(source_in(d) - 2) < 1e-6, '쉼표 한 프레임 슬립')
    settle(page)
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: abs(source_in(d) - (2 + FRAME)) < 1e-6, 'Ctrl+Z')
    for key, expected in (('Shift+ArrowRight', 1.11), ('End', 4), ('Home', 0.01)):
        size.focus()
        page.keyboard.press(key)
        wait_doc(env, page, target, lambda d: cut_of(d)['motion']['scale'] == expected, key)
        settle(page)
    check(len(doc(env, target)['cuts']) == 2, '단축키가 컷을 지우거나 더했습니다')


def number_keys(env, page, ctx):
    target = opened(env, page, '숫자 칸 단축키', ctx=ctx)
    panel = cut_panel(page)
    scale = box(panel, '크기')
    scale.click()
    scale.fill('50')
    scale.press('Enter')
    wait_doc(env, page, target, lambda d: cut_of(d)['motion']['scale'] == 0.5, '크기 50')
    settle(page)
    page.keyboard.press('.')
    wait_doc(env, page, target, lambda d: abs(source_in(d) - (2 + FRAME)) < 1e-6, 'Enter 뒤 숫자 칸에서 마침표 슬립')
    check(scale.input_value() == '50' and scale.evaluate(FOCUSED_JS), f'슬립 키가 숫자 칸에 글자를 넣었습니다: {scale.input_value()}')
    settle(page)
    page.keyboard.press(',')
    wait_doc(env, page, target, lambda d: abs(source_in(d) - 2) < 1e-6, '숫자 칸에서 쉼표 슬립')
    page.keyboard.press('Space')
    page.get_by_role('button', name='멈춤').wait_for(timeout=3000)
    page.keyboard.press('Space')
    page.get_by_role('button', name='재생').wait_for(timeout=3000)
    check(scale.input_value() == '50', f'Space가 숫자 칸에 글자를 넣었습니다: {scale.input_value()!r}')
    scale.press('ArrowUp')
    wait_doc(env, page, target, lambda d: cut_of(d)['motion']['scale'] == 0.51, '숫자 칸 위 화살표는 바로 저장')
    settle(page)
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: cut_of(d)['motion']['scale'] == 0.5, '숫자 칸에서 Ctrl+Z')
    across = box(panel, '위치 가로')
    across.click()
    across.fill('')
    page.keyboard.type('0.25')
    across.press('Enter')
    now = wait_doc(env, page, target, lambda d: cut_of(d)['motion']['pos'][0] == 0.25, '소수점 직접 입력')
    check(abs(source_in(now) - 2) < 1e-6, f'소수점 입력이 슬립했습니다: {source_in(now)}')
    speed = box(panel, '배속')
    speed.click()
    page.keyboard.press('End')
    page.keyboard.type('.5')
    speed.press('Enter')
    wait_doc(env, page, target, lambda d: cut_of(d)['speed'] == 1.5, '있는 값 뒤에 소수점 붙이기')


def slider_undo(env, page, ctx):
    target = opened(env, page, '슬라이더 되돌리기', ctx=ctx)
    page.wait_for_function('() => document.querySelector(".pv-video.on")')
    panel = cut_panel(page)
    knob = slider(panel, '불투명도')
    knob.scroll_into_view_if_needed()
    rect = knob.bounding_box()
    y = rect['y'] + rect['height'] / 2
    page.mouse.move(rect['x'] + rect['width'] - 2, y)
    page.mouse.down()
    page.mouse.move(rect['x'] + rect['width'] * 0.7, y, steps=6)
    page.wait_for_timeout(700)
    page.mouse.move(rect['x'] + rect['width'] * 0.4, y, steps=6)
    page.wait_for_function('() => +getComputedStyle(document.querySelector(".pv-video.on")).opacity < 0.6')
    check(cut_of(doc(env, target))['opacity'] == 1, '끄는 동안 저장했습니다')
    check(35 <= int(box(panel, '불투명도').input_value()) <= 45, f'끄는 동안 숫자가 따라오지 않습니다: {box(panel, "불투명도").input_value()}')
    page.mouse.up()
    now = wait_doc(env, page, target, lambda d: cut_of(d)['opacity'] < 1, '끌어 놓은 값')
    check(0.35 <= cut_of(now)['opacity'] <= 0.45, f'놓은 자리의 값이 아닙니다: {cut_of(now)["opacity"]}')
    settle(page)
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: cut_of(d)['opacity'] == 1, 'Ctrl+Z 한 번')
    page.wait_for_function(f'() => ({LAYER_JS})().opacity === 1')
    box(panel, '불투명도').fill('40')
    box(panel, '불투명도').press('Enter')
    wait_doc(env, page, target, lambda d: cut_of(d)['opacity'] == 0.4, '불투명도 40')
    settle(page)
    knob.dblclick(position={'x': rect['width'] * 0.2, 'y': rect['height'] / 2})
    wait_doc(env, page, target, lambda d: cut_of(d)['opacity'] == 1, '두 번 눌러 기본값')
    settle(page)
    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: cut_of(d)['opacity'] == 0.4, '두 번 누르기 전 값')


def time_steppers(env, page, ctx):
    target = opened(env, page, '시간 스테퍼', ctx=ctx)
    pick_cell(page, 'cl_empty')
    panel = cell_panel(page)

    def span(now):
        cell = now['cells'][0]
        return cell['seq_in'], cell['seq_out']

    for button, modifiers, expected in (('시작 1프레임 빼기', [], (299, 480)), ('시작 1프레임 더하기', [], (300, 480)), ('끝 1프레임 더하기', ['Shift'], (300, 490)),
                                        ('길이 1프레임 빼기', [], (300, 489))):
        panel.get_by_role('button', name=button).click(modifiers=modifiers)
        wait_doc(env, page, target, lambda d: span(d) == expected, button)
        check(panel.get_by_role('button', name=button).evaluate(FOCUSED_JS), f'{button}: 누른 뒤 초점이 단추를 떠났습니다')
        settle(page)
    clip_of(page, 'a_sync').click()
    sound = panel_of(page)
    end = lambda now: next(c for c in now['audio']['clips'] if c['id'] == 'a_sync')
    sound.get_by_role('button', name='끝 1프레임 빼기').click()
    wait_doc(env, page, target, lambda d: end(d)['seq_out'] == 119, '소리 끝 한 프레임')
    settle(page)
    sound.get_by_role('button', name='시작 1프레임 더하기').click(modifiers=['Shift'])
    wait_doc(env, page, target, lambda d: end(d)['seq_in'] == 10, '소리 시작 열 프레임')
    box(sound, '시작').fill('0')
    box(sound, '시작').press('Enter')
    wait_doc(env, page, target, lambda d: end(d)['seq_in'] == 0, '소리 시작 직접 입력')


def focus_14(env, page, ctx):
    target = opened(env, page, '컨트롤 초점', ctx=ctx, extra=[{'op': 'cut.set_audio', 'target_id': 'c_a', 'args': {'audio': {'level_db': 0}}}])
    panel = cut_panel(page)
    switch = panel.get_by_role('switch', name='원본 소리')
    switch.click()
    wait_doc(env, page, target, lambda d: cut_of(d)['audio'] is None, '컷 소리 끄기')
    check(switch.count() == 0, '동기 소리가 있는 컷에 스위치가 남았습니다')
    check(slider(panel, '원본 소리 음량').evaluate(FOCUSED_JS), '스위치가 사라진 뒤 초점이 음량 슬라이더로 가지 않았습니다')
    opacity = slider(panel, '불투명도')
    rect = opacity.bounding_box()
    page.mouse.click(rect['x'] + rect['width'] / 2, rect['y'] + rect['height'] / 2)
    check(opacity.evaluate(FOCUSED_JS), '슬라이더를 누른 뒤 초점이 슬라이더에 없습니다')
    wait_doc(env, page, target, lambda d: cut_of(d)['opacity'] < 1, '홈 누르기')


def tab_15(env, page, ctx):
    opened(env, page, '컨트롤 Tab', ctx=ctx)
    page.get_by_role('button', name='1프레임 뒤로 슬립').focus()
    seen = []
    for _ in range(4):
        page.keyboard.press('Tab')
        seen.append(page.evaluate('() => document.activeElement.getAttribute("aria-label")'))
    check(seen == ['디졸브 인 조절', '디졸브 인', '디졸브 아웃 조절', '디졸브 아웃'], f'Tab 순서가 화면을 읽는 순서가 아닙니다: {seen}')
    pick_cell(page, 'cl_empty')
    start = cell_panel(page).get_by_role('button', name='시작 1프레임 빼기')
    start.focus()
    seen = []
    for _ in range(2):
        page.keyboard.press('Tab')
        seen.append(page.evaluate('() => document.activeElement.getAttribute("aria-label")'))
    check(seen == ['시작', '시작 1프레임 더하기'], f'스테퍼 Tab 순서가 다릅니다: {seen}')
    field = box(cell_panel(page), '시작')
    before = field.input_value()
    field.fill('1')
    field.press('Escape')
    check(field.input_value() == before and cell_panel(page).count() == 1, 'Esc가 입력만 되돌리지 않았습니다')


def narrow_16(env, page, ctx):
    long_values = [{'op': 'audio.update_clip', 'target_id': 'a_sync', 'args': {'level_db': -59.9}},
                   {'op': 'cut.set_motion', 'target_id': 'c_a', 'args': {'scale': 4, 'pos': [0.99, 0.01]}}]
    opened(env, page, '컨트롤 좁은 폭', ctx=ctx, extra=long_values)
    if ctx['width'] > 360:
        page.get_by_role('separator', name='편집 속성 크기').focus()
        for _ in range(30):
            page.keyboard.press('ArrowRight')
    fits(page, '컷 속성')
    row = page.evaluate(SLIP_ROW_JS)
    check(row['keysRight'] <= row['panelRight'], f'슬립 행이 속성창 밖입니다: {row}')
    page.locator('.insp').screenshot(path=str(ctx['out'] / f'controls-narrow-cut-{ctx["width"]}.png'))
    pick_cell(page, 'cl_empty')
    fits(page, '빈 칸 속성')
    page.locator('.insp').screenshot(path=str(ctx['out'] / f'controls-narrow-cell-{ctx["width"]}.png'))
    clip_of(page, 'a_sync').click()
    fits(page, '소리 속성')
    box(panel_of(page), '끝').fill('1918')
    fits(page, '소리 속성의 긴 프레임 값')
    page.locator('.insp').screenshot(path=str(ctx['out'] / f'controls-narrow-sound-{ctx["width"]}.png'))
    box(panel_of(page), '끝').press('Escape')


def aligned(panel, what):
    panel.wait_for()
    found = panel.evaluate(ALIGN_JS)
    check(found and {align for _, align in found} == {'right'}, f'{what}: 숫자 칸 정렬이 서로 다릅니다: {found}')


def number_align(env, page, ctx):
    target = opened(env, page, '숫자 정렬', ctx=ctx)
    aligned(cut_panel(page), '컷 속성')
    pick_cell(page, 'cl_empty')
    aligned(cell_panel(page), '빈 칸 속성')
    clip_of(page, 'a_sync').click()
    aligned(panel_of(page), '소리 속성')
    page.route('**/api/me', json_route(200, {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}))
    open_editor(env, page, target)
    clip_of(page, 'a_sync').click()
    aligned(panel_of(page), '작업자 소리 속성')
    page.unroute('**/api/me')
    open_shorts(env, page, Shorts(env).project(ctx, '숫자 정렬 숏츠'))
    aligned(page.get_by_role('complementary', name='고치기'), '숏츠 속성')


def stage_is(page, pos, what):
    want = {'ox': pos[0], 'oy': pos[1], 'left': pos[0], 'top': pos[1], 'line': pos[0]}
    now = page.evaluate(STAGE_JS)
    check(all(abs(float(now[key].rstrip('%')) - value * 100) < 0.01 for key, value in want.items()), f'{what}: 미리보기가 {pos}를 따라가지 않습니다: {now}')


def grab(page, target, at, to):
    target.scroll_into_view_if_needed()
    rect = target.bounding_box()
    point = lambda ratio: (rect['x'] + rect['width'] * ratio[0], rect['y'] + rect['height'] * ratio[1])
    page.mouse.move(*point(at))
    page.mouse.down()
    page.mouse.move(*point(to), steps=8)


def shorts_drag(env, page, ctx):
    seed = Shorts(env)
    short = seed.project(ctx, '숏츠 중심 끌기')
    open_shorts(env, page, short)
    panel = page.get_by_role('complementary', name='고치기')
    saved_pos = lambda: short_cut(seed, short, 'c_seed0')['motion']['pos']
    sent = []
    page.on('request', lambda request: sent.append(request.url) if request.url.endswith('/batch') else None)
    before = saved_pos()
    for axis, name, to in ((0, '가로', (0.92, 0.5)), (1, '세로', (0.2, 0.5))):
        knob = slider(panel, f'중심 {name}')
        number = box(panel, f'중심 {name}')
        grab(page, knob, (0.5, 0.5), to)
        pos = list(before)
        pos[axis] = float(number.input_value())
        check(pos[axis] != before[axis], f'{name}: 끌어도 숫자가 그대로입니다')
        stage_is(page, pos, f'{name} 슬라이더 끄는 중')
        check(not sent and saved_pos() == before, f'{name}: 끄는 중에 저장했습니다')
        page.mouse.up()
        wait_server(saved_pos, pos, f'{name} 놓기')
        stage_is(page, pos, f'{name} 놓은 뒤')
        check(len(sent) == 1, f'{name}: 끌기 한 번이 {len(sent)}번 저장됐습니다')
        page.keyboard.press('Control+z')
        wait_server(saved_pos, before, f'{name} 되돌리기 한 번')
        page.wait_for_function('([name, value]) => document.querySelector(`input[aria-label="${name}"]`).value === value', arg=[f'중심 {name}', f'{before[axis]:.2f}'])
        sent.clear()
        grab(page, knob, (0.5, 0.5), to)
        knob.dispatch_event('pointercancel', {'pointerId': 1, 'bubbles': True})
        page.mouse.up()
        page.wait_for_timeout(400)
        stage_is(page, before, f'{name} pointercancel 뒤')
        check(number.input_value() == f'{before[axis]:.2f}' and not sent, f'{name}: 취소한 끌기가 남았습니다: {number.input_value()} {sent}')
    handle = page.locator('.vstage .knob')
    stage = page.locator('.vstage')
    stage.scroll_into_view_if_needed()
    rect, start = stage.bounding_box(), handle.bounding_box()
    page.mouse.move(start['x'] + start['width'] / 2, start['y'] + start['height'] / 2)
    page.mouse.down()
    page.mouse.move(rect['x'] + rect['width'] * 0.7, rect['y'] + rect['height'] * 0.3, steps=8)
    followed = [box(panel, '중심 가로').input_value(), box(panel, '중심 세로').input_value()]
    check(followed == ['0.70', '0.30'], f'화면 손잡이를 끄는 동안 숫자 칸이 따라오지 않습니다: {followed}')
    page.mouse.up()
    wait_server(saved_pos, [0.7, 0.3], '화면 손잡이 놓기')


def error_17(env, page, ctx):
    target = opened(env, page, '슬라이더 저장 실패', ctx=ctx)
    panel = cut_panel(page)
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'probe'}))
    slider(panel, '원본 소리 음량').focus()
    page.keyboard.press('Shift+ArrowLeft')
    page.get_by_text('저장하지 못해 되돌렸어요').first.wait_for()
    page.wait_for_function('() => document.querySelector(\'.insp input[aria-label="원본 소리 음량"]\').value === "0"')
    check(slider(panel, '원본 소리 음량').get_attribute('aria-valuenow') == '0', '저장에 실패했는데 슬라이더가 되돌아오지 않았습니다')
    page.unroute('**/api/projects/*/batch')
    slider(panel, '원본 소리 음량').focus()
    page.keyboard.press('ArrowLeft')
    wait_doc(env, page, target, lambda d: clip_level(d, 'a_sync') == -1, '실패 뒤 다시 조절')


def resize_18(env, page, ctx):
    opened(env, page, '컨트롤 창 크기', ctx=ctx)
    panel = cut_panel(page)
    box(panel, '크기').fill('70')
    for width, height in ((360, 900), (1100, 800), (1440, 1000)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(250)
        fits(page, f'{width} 폭')
        check(box(panel, '크기').input_value() == '70', f'{width} 폭으로 바꾸자 입력 중이던 글이 사라졌습니다')


STATES = [
    ('controls-panels', panels, [1440, 360], STACKED),
    ('controls-volume-sync', volume_sync, [1440, 360], STACKED),
    ('controls-slider-keys', slider_keys, [1440], STACKED),
    ('controls-number-keys', number_keys, [1440], STACKED),
    ('controls-slider-undo', slider_undo, [1440, 360], STACKED),
    ('controls-time-steppers', time_steppers, [1440, 360], STACKED),
    ('controls-number-align', number_align, [1440, 360], STACKED),
    ('controls-shorts-drag', shorts_drag, [1440, 360], ()),
    ('controls-focus-14', focus_14, [1440], STACKED), ('controls-tab-15', tab_15, [1440], STACKED),
    ('controls-narrow-16', narrow_16, [1440, 360], STACKED), ('controls-error-17', error_17, [1440], (*SAVE_FAILED, *STACKED)),
    ('controls-resize-18', resize_18, [1440], STACKED),
]
