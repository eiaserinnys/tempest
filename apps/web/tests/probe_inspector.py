import io
import re
import time

from PIL import Image

from probe_editor import doc, open_editor, project, select_cut
from probe_preview_layers import seek
from probe_shorts import open_shorts
from probe_shorts_seed import Shorts
from probe_support import LINES_JS, check, json_route

REJECT_TEXT = '원본이 모자라 배속을 바꾸지 않았어요'
CONFLICT_TEXT = '다른 곳에서 먼저 고쳐서 새로 불러왔어요'
SLOW_BATCH_JS = '''() => { const send = window.fetch; window.batchesSent = 0; window.fetch = async (url, init) => {
  if (String(url).endsWith('/batch')) { window.batchesSent += 1; await new Promise(done => setTimeout(done, 600)); }
  return send(url, init); }; }'''
FIELDS = ['디졸브 인', '디졸브 아웃', '불투명도', '크기', '위치 가로', '위치 세로', '배속']
REJECTED = ({'rule': 'console-error', 'selector': 'console', 'why': '원본이 모자라는 배속을 보낸 묶음이 받은 400. 서버 거절 안내를 보이려고 일부러 만든 응답'},
            {'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 화면 흐름 밖에서 아래 판을 덮는 것은 의도한 겹침'},
            {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})
WORKER = {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}
TOKENS_JS = '''() => { const el = document.body.appendChild(document.createElement('span'));
  const read = name => { el.style.color = `var(${name})`; return getComputedStyle(el).color; };
  const out = {surface2: read('--surface-2'), text: read('--text'), text2: read('--text-2')}; el.remove(); return out; }'''
STYLE_JS = 'el => [getComputedStyle(el.parentElement).backgroundColor, getComputedStyle(el).color, getComputedStyle(el.parentElement).opacity]'
CUT_OFF_JS = '''() => { const insp = document.querySelector('.insp'); const edge = insp.getBoundingClientRect().bottom;
  return [...insp.querySelectorAll('h2, p, dt, dd, .input, .kbd, img')].filter(el => { const r = el.getBoundingClientRect(); return r.top < edge - 0.5 && r.bottom > edge + 0.5 || r.top >= edge; }).map(el => el.textContent.trim() || el.tagName); }'''
SLIP_ROW_JS = '''() => { const rect = sel => document.querySelector(sel).getBoundingClientRect(); const middle = r => r.top + r.height / 2;
  const stepper = rect('.insp .facts dd.row .stepper'), keys = rect('.insp .facts .keys');
  return {stepperLeft: stepper.left, stepperWidth: stepper.width, stepperHeight: stepper.height, stepperMiddle: middle(stepper),
    keysMiddle: middle(keys), keysRight: keys.right, controlLeft: rect('.insp .facts [role=slider]').left, panelRight: rect('.insp').right}; }'''
OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
INSPECTOR_FIT_JS = '''() => { const insp = document.querySelector('.insp'); const box = insp.getBoundingClientRect();
  return insp.scrollWidth <= insp.clientWidth + 1 && [...insp.querySelectorAll('.facts dd, .facts .input')].every(el => { const r = el.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1; }); }'''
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


def check_toast_line(page, ctx):
    toast = page.locator('.toast')
    text = toast.get_by_text(REJECT_TEXT)
    close = toast.get_by_role('button', name='알림 닫기')
    words, button, box = text.bounding_box(), close.bounding_box(), toast.bounding_box()
    check(text.evaluate(LINES_JS) == 1, f'{ctx["width"]}에서 배속 거절 알림이 한 줄이 아닙니다')
    middle = abs((words['y'] + words['height'] / 2) - (button['y'] + button['height'] / 2))
    inside = button['x'] >= words['x'] + words['width'] - 1 and button['x'] + button['width'] <= min(box['x'] + box['width'], ctx['width'])
    check(middle <= 2 and inside, f'{ctx["width"]}에서 알림 닫기 단추가 밀렸습니다: 글 {words} 단추 {button} 알림 {box}')


def reject_speed(env, page, ctx):
    target = project(env, ctx, '모자라는 배속', cuts=1)
    open_editor(env, page, target)
    select_cut(page)
    before = the_cut(env, target)
    enter(page, '배속', '8')
    page.get_by_text(REJECT_TEXT).wait_for()
    check_toast_line(page, ctx)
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


def luminance(rgb):
    linear = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in (c / 255 for c in rgb)]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def painted(locator):
    image = Image.open(io.BytesIO(locator.screenshot())).convert('RGB')
    colors = sorted(image.getcolors(image.width * image.height), reverse=True)
    back = colors[0][1]
    front = max((color for _, color in colors), key=lambda color: sum((a - b) ** 2 for a, b in zip(color, back)))
    high, low = sorted((luminance(back), luminance(front)), reverse=True)
    return back, (high + 0.05) / (low + 0.05)


def looks(page, boxes):
    tokens = page.evaluate(TOKENS_JS)
    seen = {}
    for name, box in boxes.items():
        box.scroll_into_view_if_needed()
        unit = box.locator('xpath=following-sibling::*')
        seen[name] = {'style': box.evaluate(STYLE_JS), 'back': painted(box)[0], 'value': painted(box)[1] if box.input_value() else None,
                      'unit': painted(unit)[1] if unit.count() else None}
    return tokens, seen


def check_disabled_look(env, page, ctx, open_screen, boxes_of, what):
    open_screen()
    page.mouse.move(0, 0)
    tokens, owner = looks(page, boxes_of())
    page.route('**/api/me', json_route(200, WORKER))
    open_screen()
    page.mouse.move(0, 0)
    boxes = boxes_of()
    _, seen = looks(page, boxes)
    for name, look in seen.items():
        check(boxes[name].is_disabled(), f'작업자 창에서 {what}「{name}」 칸이 열려 있습니다')
        check(owner[name]['style'] == [tokens['surface2'], tokens['text'], '1'], f'편집자 창 {what}「{name}」 칸 모양이 바뀌었습니다: {owner[name]["style"]}')
        check(look['style'] == ['rgba(0, 0, 0, 0)', tokens['text2'], '1'] and look['back'] != owner[name]['back'], f'작업자 창 {what}「{name}」 칸이 편집자 창과 같아 보입니다: {look}')
        for part in ('value', 'unit'):
            check(look[part] is None or look[part] >= 4.5, f'작업자 창 {what}「{name}」 {part} 글자 대비가 {look[part]}입니다')
    page.screenshot(path=str(ctx['out'] / f'inspector-worker-{what.strip() or "cut"}-{ctx["width"]}.png'))


def worker(env, page, ctx):
    target = free_project(env, ctx, '작업자 속성창')
    check_disabled_look(env, page, ctx, lambda: opened(env, page, target), lambda: {name: field(page, name) for name in FIELDS}, '')
    check(page.get_by_role('button', name='컷 빼기').count() == 0, '작업자에게 컷 빼기 단추가 보입니다')


def worker_shorts(env, page, ctx):
    target = Shorts(env).project(ctx, '작업자 중심 칸')
    check_disabled_look(env, page, ctx, lambda: open_shorts(env, page, target),
                        lambda: {name: page.get_by_label(name, exact=True) for name in ('중심 가로', '중심 세로')}, '숏츠 ')


def worker_slate(env, page, ctx):
    target = project(env, ctx, '작업자 슬레이트', cuts=1)
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'slate-{time.time_ns()}', 'ops': [
        {'op': 'slate.add', 'args': {'id': 'sl_look', 'bg': 'black', 'slot': {'from_marker': 4, 'to_marker': 8}, 'text': {'KO': '곧 만나요'}}}]})

    def open_slate():
        open_editor(env, page, target)
        page.locator('.clip.slate').click()

    check_disabled_look(env, page, ctx, open_slate, lambda: {'슬레이트 글자 KO': page.get_by_label('슬레이트 글자 KO')}, '슬레이트 ')


def wheel(env, page, ctx):
    page.set_viewport_size({'width': 1100, 'height': 800})
    target = free_project(env, ctx, '휠')
    opened(env, page, target)
    before = the_cut(env, target)
    box = field(page, '크기')
    box.click()
    rect = box.bounding_box()
    page.mouse.move(rect['x'] + rect['width'] / 2, rect['y'] + rect['height'] / 2)
    panel = page.locator('.insp')
    top = panel.evaluate('el => el.scrollTop')
    page.mouse.wheel(0, 120)
    page.wait_for_timeout(400)
    moved = panel.evaluate('el => el.scrollTop') - top
    check(box.input_value() == '100' and moved > 0, f'휠이 값을 바꾸거나 속성창을 못 넘겼습니다: 값 {box.input_value()}, 스크롤 {moved}')
    box.blur()
    page.wait_for_timeout(1000)
    check(the_cut(env, target) == before, f'휠 뒤 칸을 벗어나자 문서가 바뀌었습니다: {the_cut(env, target)["motion"]}')


def step(env, page, ctx):
    target = free_project(env, ctx, '화살표 단계')
    opened(env, page, target)
    for name, keys, expected in STEPS:
        box = field(page, name)
        box.focus()
        seen = []
        for key in keys:
            box.press(key)
            page.wait_for_function('([el, was]) => el.value !== was || el.value === "100"', arg=[box.element_handle(), seen[-1] if seen else ''])
            seen.append(box.input_value())
        check(seen == expected, f'「{name}」 화살표 단계: {keys} → {seen} (기대 {expected})')
    wait_cut(env, page, target, lambda c: c['motion']['pos'] == [0.5, 0.49] and c['dissolve_in'] == 1 and c['motion']['scale'] == 1.01 and c['speed'] == 0.9, '화살표로 바꾼 값 저장')


def plain(env, page, ctx):
    target = free_project(env, ctx, '증감 화살표 없음')
    opened(env, page, target)
    for name in FIELDS:
        box = field(page, name)
        box.scroll_into_view_if_needed()
        page.mouse.move(0, 0)
        rect = box.bounding_box()
        clip = {'x': rect['x'] + rect['width'] / 2, 'y': rect['y'], 'width': rect['width'] / 2, 'height': rect['height']}
        unit = box.locator('xpath=following-sibling::*')
        place = unit.bounding_box() if unit.count() else None
        idle = page.screenshot(clip=clip)
        box.hover()
        page.wait_for_timeout(150)
        hovered = page.screenshot(clip=clip)
        box.click()
        page.wait_for_timeout(150)
        clicked = page.screenshot(clip=clip)
        check(idle == hovered == clicked, f'{ctx["width"]}에서 「{name}」 칸에 올리거나 누르면 증감 화살표가 뜹니다')
        check(place == (unit.bounding_box() if unit.count() else None), f'「{name}」 단위 글자가 움직였습니다')
        box.blur()


def invalid(env, page, ctx):
    target = free_project(env, ctx, '잘못된 값')
    opened(env, page, target)
    sent = []
    page.on('request', lambda request: sent.append(request.url) if request.url.endswith('/batch') else None)
    for typed in ('abc', ''):
        box = field(page, '크기')
        box.focus()
        box.select_text()
        page.keyboard.press('Delete')
        page.keyboard.type(typed)
        box.press('Enter')
        page.wait_for_timeout(500)
        check(box.input_value() == '100' and not sent, f'「{typed}」 입력 뒤 값 {box.input_value()}, 저장 요청 {len(sent)}번')


def hint(env, page, ctx):
    page.set_viewport_size({'width': ctx['width'], 'height': {1440: 900, 1100: 800, 360: 900}[ctx['width']]})
    target = free_project(env, ctx, '슬립 안내')
    opened(env, page, target)
    for name, side in (('1프레임 앞으로 슬립', '앞'), ('1프레임 뒤로 슬립', '뒤')):
        title = page.get_by_role('button', name=name).get_attribute('title')
        check(title == f'1프레임 {side}, Shift 10프레임', f'슬립 단추 안내가 title에 없습니다: {title}')
    check(page.locator('.insp').get_by_text('10프레임').count() == 0, '따로 선 Shift 안내 줄이 남아 있습니다')
    if ctx['width'] == 1440:
        page.locator('.insp').evaluate('el => { el.scrollTop = el.scrollHeight; }')
        cut_off = page.evaluate(CUT_OFF_JS)
        check(not cut_off, f'1440x900에서 끝까지 내려도 패널 아래 가장자리에 걸린 것이 있습니다: {cut_off}')
        page.locator('.insp').evaluate('el => { el.scrollTop = 0; }')
    row = page.evaluate(SLIP_ROW_JS)
    check(abs(row['stepperLeft'] - row['controlLeft']) <= 1 and abs(row['stepperMiddle'] - row['keysMiddle']) <= 1 and row['keysRight'] <= row['panelRight'],
          f'{ctx["width"]}에서 슬립 행 모양이 어긋났습니다: {row}')
    print('slip-row', ctx['width'], row, flush=True)
    page.screenshot(path=str(ctx['out'] / f'inspector-hint-{ctx["width"]}.png'))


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
    order = [label for name in FIELDS for label in (f'{name} 조절', name)]
    for _ in order:
        page.keyboard.press('Tab')
        seen.append(page.evaluate('() => document.activeElement.getAttribute("aria-label")'))
    check(seen == order, f'Tab 순서가 화면을 읽는 순서가 아닙니다: {seen}')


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


CLIPBOARD_JS = '() => navigator.clipboard.readText()'
RANGE_TEXT = re.compile(r'^원본 구간 (\S+) → (\S+)$')
REAL_NAME = 'S0102_Combo_A3DG_H_v2.mp4'
LAYOUT_JS = '''() => { const panel = document.querySelector('.insp').getBoundingClientRect();
  return [...document.querySelectorAll('.insp-file .selectable, .insp-file button, .insp .facts > dt, .insp .facts > dd')]
    .flatMap(el => { const r = el.getBoundingClientRect(); return [r.x - panel.x, r.y - panel.y, r.width, r.height, el.scrollWidth, el.clientWidth]; }); }'''
NAME_JS = '() => { const el = document.querySelector(".insp-file .selectable"); return [el.clientWidth, el.scrollWidth]; }'


def named_project(env, ctx, name):
    target = project(env, ctx, '원본 구간 이름', grid=False)
    media = env.seed.media(target, name)
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'named-{time.time_ns()}', 'ops': [
        {'op': 'cut.add', 'args': {'id': 'c_named', 'media': media['id'], 'src_in_t': {'num': 7913, 'den': 1000}, 'src_out_t': {'num': 10371, 'den': 1000}, 'seq_in': 0}}]})
    return target


def status_text(page, text):
    return page.locator('.insp-file [aria-live=polite]').get_by_text(text, exact=True)


def rest_layout(page):
    copy_button(page).scroll_into_view_if_needed()
    page.mouse.move(0, 0)
    page.wait_for_timeout(200)
    return page.evaluate(LAYOUT_JS), page.evaluate(NAME_JS)


def check_same_layout(page, rest, what):
    layout, name = rest
    now = page.evaluate(LAYOUT_JS)
    check(len(now) == len(layout) and all(abs(a - b) <= 1 for a, b in zip(layout, now)),
          f'{what}: 속성창 자리가 평소와 다릅니다. 이름 [보이는 폭, 전체 폭] {name} → {page.evaluate(NAME_JS)}')


def check_whole_name(page, what):
    client, scroll = page.evaluate(NAME_JS)
    check(scroll <= client, f'{what}: {REAL_NAME}이 잘립니다. 보이는 폭 {client}, 전체 폭 {scroll}')


def range_line(page):
    return page.get_by_role('complementary', name='고른 컷').get_by_text(RANGE_TEXT)


def copy_button(page):
    return page.get_by_role('button', name='원본 구간 복사')


def copied_line(env, page, target):
    cut = the_cut(env, target)
    seconds = [cut[key]['num'] / cut[key]['den'] for key in ('src_in_t', 'src_out_t')]
    shown = RANGE_TEXT.match(range_line(page).inner_text().strip()).groups()
    name = page.locator('.insp-file .selectable').first.inner_text()
    return f'{name} {seconds[0]:.3f}초 ~ {seconds[1]:.3f}초 ({shown[0]} → {shown[1]})'


def source_copy(env, page, ctx):
    target = named_project(env, ctx, REAL_NAME)
    opened(env, page, target)
    before, was = range_line(page).inner_text(), the_cut(env, target)['src_in_t']
    page.get_by_role('button', name='1프레임 뒤로 슬립').click(modifiers=['Shift'])
    check(range_line(page).inner_text() != before, f'슬립 직후 원본 구간 글이 그대로입니다: {before}')
    wait_cut(env, page, target, lambda c: c['src_in_t'] != was, '슬립')
    rest, icon = rest_layout(page), copy_button(page).inner_html()
    check_whole_name(page, f'{ctx["width"]} 평소')
    copy_button(page).click()
    status_text(page, '복사했어요').wait_for()
    page.mouse.move(0, 0)
    check_same_layout(page, rest, f'{ctx["width"]} 복사 성공')
    check_whole_name(page, f'{ctx["width"]} 복사 성공')
    check(copy_button(page).inner_html() != icon and copy_button(page).bounding_box()['width'] == 28, '복사 성공에 단추 아이콘이 안 바뀌거나 단추 크기가 28이 아닙니다')
    check(page.locator('.insp-file [role=status].sr-only').inner_text() == '복사했어요', '복사 알림이 화면에서 숨긴 상태 영역에 없습니다')
    expected = copied_line(env, page, target)
    check(page.evaluate(CLIPBOARD_JS) == expected, f'복사한 글이 화면 값과 다릅니다: {page.evaluate(CLIPBOARD_JS)} / {expected}')
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), f'{ctx["width"]}에서 복사 표시가 속성창을 넘칩니다')
    status_text(page, '복사했어요').wait_for(state='detached', timeout=4000)
    check(copy_button(page).inner_html() == icon, '2초 뒤 복사 아이콘으로 돌아오지 않았습니다')


STEPS = [
    ('위치 가로', ['ArrowUp', 'ArrowDown'], ['0.51', '0.50']), ('위치 세로', ['ArrowDown'], ['0.49']),
    ('디졸브 인', ['ArrowUp', 'ArrowUp', 'ArrowDown'], ['0.02', '0.03', '0.02']), ('디졸브 아웃', ['ArrowUp'], ['0.02']),
    ('불투명도', ['ArrowDown', 'ArrowUp', 'ArrowUp'], ['99', '100', '100']), ('크기', ['ArrowUp'], ['101']),
    ('배속', ['ArrowUp', 'ArrowDown', 'ArrowDown'], ['1.1', '1', '0.9']),
]
STATES = [
    ('inspector-dissolve', dissolve, [1440], ()), ('inspector-motion', motion, [1440, 360], ()), ('inspector-speed', speed, [1440], REJECTED),
    ('inspector-worker', worker, [1440, 360], ()), ('inspector-focus-14', focus_14, [1440], ()), ('inspector-tab-15', tab_15, [1440], ()),
    ('inspector-narrow-16', narrow_16, [360], ()), ('inspector-error-17', error_17, [1440, 360], REJECTED), ('inspector-resize-18', resize_18, [1440], ()),
    ('inspector-wheel', wheel, [1440], ()), ('inspector-step', step, [1440], ()), ('inspector-plain', plain, [1440, 360], ()),
    ('inspector-invalid', invalid, [1440], ()), ('inspector-hint', hint, [1440, 1100, 360], ()),
    ('inspector-worker-shorts', worker_shorts, [1440, 360], ()), ('inspector-worker-slate', worker_slate, [1440, 360], ()),
    ('inspector-source-copy', source_copy, [1440, 1100, 360], ()),
]
