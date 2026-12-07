import time

from probe_editor import doc, open_editor, project, select_cut
from probe_preview_layers import seek
from probe_support import check, json_route

REJECT_TEXT = '원본 끝을 넘어서 옮기지 않았어요'
CONFLICT_TEXT = '다른 곳에서 먼저 고쳐서 새로 불러왔어요'
SLOW_BATCH_JS = '''() => { const send = window.fetch; window.batchesSent = 0; window.fetch = async (url, init) => {
  if (String(url).endsWith('/batch')) { window.batchesSent += 1; await new Promise(done => setTimeout(done, 600)); }
  return send(url, init); }; }'''
FIELDS = ['디졸브 인', '디졸브 아웃', '불투명도', '크기', '위치 가로', '위치 세로', '배속']
REJECTED = ({'rule': 'console-error', 'selector': 'console', 'why': '원본이 모자라는 배속을 보낸 묶음이 받은 400. 서버 거절 안내를 보이려고 일부러 만든 응답'},
            {'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 화면 흐름 밖에서 아래 판을 덮는 것은 의도한 겹침'},
            {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})
WORKER = {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}
OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
INSPECTOR_FIT_JS = '''() => { const insp = document.querySelector('.insp'); const box = insp.getBoundingClientRect();
  return insp.scrollWidth <= insp.clientWidth + 1 && [...insp.querySelectorAll('.field, .field .input')].every(el => { const r = el.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1; }); }'''
LAYER_JS = '() => { const el = document.querySelector(".pv-video.on"); const r = el.getBoundingClientRect(); return {width: r.width, opacity: +getComputedStyle(el).opacity}; }'


def free_project(env, ctx, name):
    lib = env.library()
    target = project(env, ctx, name, grid=False)
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'inspector-{time.time_ns()}', 'ops': [
        {'op': 'cut.add_from_scene', 'args': {'id': 'c_in', 'scene_id': lib['scenes'][1]['id'], 'seq_in': 0}}]})
    return target


def the_cut(env, target):
    return next(c for c in doc(env, target)['cuts'])


def wait_cut(env, page, target, ok, what):
    for _ in range(40):
        if ok(the_cut(env, target)):
            return the_cut(env, target)
        page.wait_for_timeout(150)
    raise AssertionError(f'{what}: 저장 문서가 바뀌지 않았습니다: {the_cut(env, target)}')


def field(page, name):
    return page.get_by_role('complementary', name='고른 컷').get_by_label(name, exact=True)


def enter(page, name, value):
    box = field(page, name)
    box.fill(value)
    box.press('Enter')


def opened(env, page, target):
    open_editor(env, page, target)
    page.locator('.pv-stage[data-frame]').wait_for()
    select_cut(page)
    page.wait_for_function('() => document.querySelector(".pv-video.on")')


def wait_layer(page, ok, what):
    for _ in range(60):
        seen = page.evaluate(LAYER_JS)
        if ok(seen):
            return seen
        page.wait_for_timeout(100)
    raise AssertionError(f'{what}: 미리보기 층 {seen}')


def dissolve(env, page, ctx):
    target = free_project(env, ctx, '디졸브 입력')
    opened(env, page, target)
    sequence = doc(env, target)['sequence']
    enter(page, '디졸브 인', '0.5')
    cut = wait_cut(env, page, target, lambda c: c['dissolve_in'] != 0, '디졸브 인')
    frames = round(0.5 * sequence['fps']['num'] / sequence['fps']['den'])
    check(cut['dissolve_in'] == frames == 30, f'0.5초가 편집 {frames}프레임으로 저장되지 않았습니다: {cut["dissolve_in"]}')
    check(field(page, '디졸브 인').input_value() == '0.5', f'저장 뒤 들어오기 칸이 0.5가 아닙니다: {field(page, "디졸브 인").input_value()}')
    seek(page, sequence, 15)
    wait_layer(page, lambda seen: 0.05 < seen['opacity'] < 0.95, '구간 가운데의 불투명도가 0과 1 사이가 아닙니다')
    page.screenshot(path=str(ctx['out'] / f'inspector-dissolve-{ctx["width"]}.png'))
    enter(page, '디졸브 아웃', '0.25')
    cut = wait_cut(env, page, target, lambda c: c['dissolve_out'] != 0, '디졸브 아웃')
    check(cut['dissolve_out'] == 15 and cut['dissolve_in'] == 30, f'나가기 0.25초가 15프레임으로 저장되지 않았습니다: {cut}')
    rev = cut['rev']
    field(page, '디졸브 인').fill('')
    field(page, '디졸브 인').press('Enter')
    page.wait_for_timeout(500)
    check(the_cut(env, target)['rev'] == rev and field(page, '디졸브 인').input_value() == '0.5', '빈 칸이 저장되거나 칸이 되돌아오지 않았습니다')


def motion(env, page, ctx):
    target = free_project(env, ctx, '크기와 위치')
    opened(env, page, target)
    before = page.evaluate(LAYER_JS)['width']
    enter(page, '크기', '50')
    cut = wait_cut(env, page, target, lambda c: c['motion']['scale'] != 1, '크기')
    check(cut['motion']['scale'] == 0.5 and cut['motion']['pos'] == [0.5, 0.5], f'크기 50이 scale 0.5로 저장되지 않았습니다: {cut["motion"]}')
    wait_layer(page, lambda seen: abs(seen['width'] - before / 2) <= 1, f'미리보기 영상 폭이 {before}의 절반이 아닙니다')
    enter(page, '위치 가로', '0.25')
    cut = wait_cut(env, page, target, lambda c: c['motion']['pos'][0] != 0.5, '위치 가로')
    check(cut['motion'] == {'scale': 0.5, 'pos': [0.25, 0.5]}, f'가로 위치만 바뀌지 않았습니다: {cut["motion"]}')
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), f'{ctx["width"]}에서 속성창이나 화면이 가로로 넘칩니다')
    page.screenshot(path=str(ctx['out'] / f'inspector-motion-{ctx["width"]}.png'))
    enter(page, '불투명도', '40')
    cut = wait_cut(env, page, target, lambda c: c['opacity'] != 1, '불투명도')
    check(cut['opacity'] == 0.4, f'불투명도 40이 0.4로 저장되지 않았습니다: {cut["opacity"]}')


def reject_speed(env, page, ctx):
    target = project(env, ctx, '모자라는 배속', cuts=1)
    open_editor(env, page, target)
    select_cut(page)
    before = the_cut(env, target)
    enter(page, '배속', '8')
    page.get_by_text(REJECT_TEXT).wait_for()
    after = the_cut(env, target)
    check(after == before, f'거절된 배속이 문서를 바꿨습니다: {after}')
    check(field(page, '배속').input_value() == '1', f'거절 뒤 배속 칸이 1로 돌아오지 않았습니다: {field(page, "배속").input_value()}')


def speed(env, page, ctx):
    target = free_project(env, ctx, '배속')
    opened(env, page, target)
    before = the_cut(env, target)
    enter(page, '배속', '2')
    cut = wait_cut(env, page, target, lambda c: c['speed'] == 2, '배속 2')
    check(abs((cut['seq_out'] - cut['seq_in']) * 2 - (before['seq_out'] - before['seq_in'])) <= 1, f'2배에 컷 길이가 절반이 되지 않았습니다: {before["seq_out"] - before["seq_in"]} → {cut["seq_out"] - cut["seq_in"]}')
    check(field(page, '배속').input_value() == '2', '저장 뒤 배속 칸이 2가 아닙니다')
    reject_speed(env, page, ctx)


def worker(env, page, ctx):
    target = free_project(env, ctx, '작업자 속성창')
    page.route('**/api/me', json_route(200, WORKER))
    opened(env, page, target)
    for name in FIELDS:
        check(field(page, name).is_disabled(), f'작업자 창에서 「{name}」 칸이 열려 있습니다')
    check(page.get_by_role('button', name='컷 빼기').count() == 0, '작업자에게 컷 빼기 단추가 보입니다')


def focus_14(env, page, ctx):
    target = free_project(env, ctx, '입력 뒤 초점')
    opened(env, page, target)
    box = field(page, '불투명도')
    focused = 'el => el === document.activeElement'
    enter(page, '불투명도', '70')
    wait_cut(env, page, target, lambda c: c['opacity'] == 0.7, '불투명도 70')
    check(box.evaluate(focused), 'Enter로 저장한 뒤 초점이 불투명도 칸을 떠났습니다')
    box.fill('20')
    box.press('Escape')
    check(box.input_value() == '70' and box.evaluate(focused), 'Esc가 입력을 되돌리지 않았거나 초점이 사라졌습니다')
    page.wait_for_timeout(400)
    check(the_cut(env, target)['opacity'] == 0.7, 'Esc로 되돌린 값이 저장됐습니다')
    page.evaluate(SLOW_BATCH_JS)
    enter(page, '불투명도', '60')
    page.keyboard.press('Tab')
    page.wait_for_timeout(1500)
    sent = page.evaluate('() => window.batchesSent')
    check(sent == 1 and page.get_by_text(CONFLICT_TEXT).count() == 0, f'Enter 뒤 응답 전에 칸을 벗어나자 저장 요청이 {sent}번 나가거나 충돌 알림이 떴습니다')
    check(the_cut(env, target)['opacity'] == 0.6, '늦은 응답의 저장이 남지 않았습니다')


def tab_15(env, page, ctx):
    target = free_project(env, ctx, '입력 Tab 순서')
    opened(env, page, target)
    page.get_by_role('button', name='1프레임 뒤로 슬립').focus()
    seen = []
    for _ in FIELDS:
        page.keyboard.press('Tab')
        seen.append(page.evaluate('() => document.activeElement.getAttribute("aria-label")'))
    check(seen == FIELDS, f'Tab 순서가 화면을 읽는 순서가 아닙니다: {seen}')


def narrow_16(env, page, ctx):
    target = free_project(env, ctx, '좁은 폭 속성창')
    opened(env, page, target)
    enter(page, '크기', '50')
    wait_cut(env, page, target, lambda c: c['motion']['scale'] == 0.5, '크기')
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), '360에서 속성창이나 화면이 가로로 넘칩니다')
    for name in FIELDS:
        box = field(page, name)
        box.scroll_into_view_if_needed()
        rect = box.bounding_box()
        check(rect['width'] >= 40 and rect['x'] >= 0 and rect['x'] + rect['width'] <= 360, f'360에서 「{name}」 칸이 밀리거나 좁아졌습니다: {rect}')
    page.screenshot(path=str(ctx['out'] / 'inspector-narrow-360.png'))


def error_17(env, page, ctx):
    reject_speed(env, page, ctx)


def resize_18(env, page, ctx):
    target = free_project(env, ctx, '창 크기 속성창')
    opened(env, page, target)
    field(page, '크기').fill('70')
    for width, height in ((360, 900), (1440, 1000)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(250)
        check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), f'{width} 폭에서 속성창이나 화면이 넘칩니다')
        check(field(page, '크기').input_value() == '70', f'{width} 폭으로 바꾸자 입력 중이던 글이 사라졌습니다')
    check(page.get_by_role('complementary', name='고른 컷').count() == 1, '폭을 바꾸자 고른 컷이 풀렸습니다')


STATES = [
    ('inspector-dissolve', dissolve, [1440], ()), ('inspector-motion', motion, [1440, 360], ()), ('inspector-speed', speed, [1440], REJECTED),
    ('inspector-worker', worker, [1440], ()), ('inspector-focus-14', focus_14, [1440], ()), ('inspector-tab-15', tab_15, [1440], ()),
    ('inspector-narrow-16', narrow_16, [360], ()), ('inspector-error-17', error_17, [1440], REJECTED), ('inspector-resize-18', resize_18, [1440], ()),
]
