from probe_drag import build, cut_of, hold, lane_y, per_frame, release, shot, wait_for_cut, body_center
from probe_editor import open_editor
from probe_support import check

KEY = 'tempest.timeline.zoom'
ZOOM_IN = 'button[aria-label="확대"]'
ZOOM_OUT = 'button[aria-label="축소"]'
ZOOM_FIT = 'button[aria-label="전체 맞춤"]'
STORED_JS = f'() => Number(localStorage.getItem("{KEY}") || 1)'
CANVAS_JS = '() => { const tl = document.querySelector(".tl"); const canvas = document.querySelector(".tl-canvas"); return {canvas: canvas.getBoundingClientRect().width, visible: tl.clientWidth - canvas.offsetLeft, scrolls: tl.scrollWidth > tl.clientWidth + 1}; }'
PLAYHEAD_JS = '() => document.querySelector(".tl-playhead").getBoundingClientRect().x'
LABELS_JS = '''() => {
  const rects = [...document.querySelectorAll(".tick-n")].map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0).sort((a, b) => a.left - b.left);
  return {count: rects.length, overlaps: rects.filter((r, i) => i > 0 && r.left < rects[i - 1].right).length};
}'''
ACTIVE_LABEL_JS = '() => document.activeElement.getAttribute("aria-label")'


def pair(env, ctx, name, grid=False):
    return build(env, ctx, name, grid, [('c_a', 1, 1, 60), ('c_b', 0, 2, 400)])


def width_of(page, cut_id='c_a'):
    return page.locator(f'[data-cut="{cut_id}"]').bounding_box()['width']


def fresh_open(env, page, target):
    open_editor(env, page, target)
    page.evaluate(f'() => localStorage.removeItem("{KEY}")')
    open_editor(env, page, target)


def over_timeline(page):
    page.locator('.tl').scroll_into_view_if_needed()
    box = page.locator('.tl').bounding_box()
    top = max(box['y'], 0)
    bottom = min(box['y'] + box['height'], page.viewport_size['height'])
    page.mouse.move(box['x'] + box['width'] / 2, (top + bottom) / 2)


def ctrl_wheel(page, delta):
    over_timeline(page)
    page.keyboard.down('Control')
    page.mouse.wheel(0, delta)
    page.keyboard.up('Control')
    page.wait_for_timeout(250)


def edge_zoom(page, button, limit):
    for _ in range(40):
        if page.locator(button).get_attribute('aria-disabled') == 'true':
            break
        page.locator(button).click()
        page.wait_for_timeout(60)
    check(page.locator(button).get_attribute('aria-disabled') == 'true', f'{button}가 한계에서 비활성 표시가 되지 않습니다')
    check(abs(page.evaluate(STORED_JS) - limit) < 1e-6, f'한계 배율이 {limit}가 아닙니다: {page.evaluate(STORED_JS)}')
    check(page.locator(button).evaluate('el => el === document.activeElement'), f'{button}를 눌러 한계에 닿자 초점이 사라집니다')


def zoom(env, page, ctx):
    target = pair(env, ctx, '타임라인 줌')
    fresh_open(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    check(page.locator(ZOOM_IN).count() == 1 and page.locator(ZOOM_OUT).count() == 1 and page.locator(ZOOM_FIT).count() == 1, '박자 바에 축소, 확대, 전체 맞춤 단추가 하나씩 없습니다')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '줌 단추를 두자 가로 넘침이 생깁니다')
    for sel in (ZOOM_IN, ZOOM_OUT, ZOOM_FIT):
        box = page.locator(sel).bounding_box()
        check(box['x'] >= 0 and box['x'] + box['width'] <= ctx['width'], f'{sel}가 창 밖에 있습니다: {box}')
    base = width_of(page)
    playhead = page.evaluate(PLAYHEAD_JS)
    page.locator(ZOOM_IN).click()
    page.locator(ZOOM_IN).click()
    page.wait_for_timeout(200)
    zoomed = width_of(page)
    check(zoomed >= base * 2, f'확대 두 번에 컷 폭이 2배가 되지 않습니다: {base} -> {zoomed}')
    check(abs(page.evaluate(PLAYHEAD_JS) - playhead) <= 2, f'확대하자 재생 위치가 화면에서 튑니다: {playhead} -> {page.evaluate(PLAYHEAD_JS)}')
    shot(page, ctx, 'zoomed')
    page.reload()
    page.locator('.tl-canvas').wait_for()
    check(abs(width_of(page) - zoomed) <= 1, f'새로고침 뒤 배율이 유지되지 않습니다: {zoomed} -> {width_of(page)}')
    before = cut_of(env, target, 'c_a')
    ppf = per_frame(page, before)
    page.locator('[data-cut="c_a"]').scroll_into_view_if_needed()
    start = body_center(page, 'c_a')
    hold(page, start, (start[0] + 40, start[1]))
    release(page)
    moved = wait_for_cut(env, page, target, 'c_a', lambda c: c['seq_in'] != before['seq_in'], '확대 뒤 끌기')
    check(abs(moved['seq_in'] - before['seq_in'] - 40 / ppf) <= 1, f'확대 뒤 40px 끌기가 그 폭의 프레임이 아닙니다: {before["seq_in"]} -> {moved["seq_in"]}, 프레임당 {ppf}px')
    page.locator(ZOOM_FIT).click()
    page.wait_for_timeout(200)
    info = page.evaluate(CANVAS_JS)
    check(info['canvas'] <= info['visible'], f'전체 맞춤 뒤 캔버스가 보이는 폭을 넘습니다: {info}')
    shot(page, ctx, 'fit')
    page.evaluate(f'() => localStorage.setItem("{KEY}", "1")')
    page.reload()
    page.locator('.tl-canvas').wait_for()
    one = width_of(page)
    ctrl_wheel(page, -300)
    check(width_of(page) > one * 1.2, f'Ctrl+휠 위로가 확대하지 않습니다: {one} -> {width_of(page)}')
    page.evaluate('() => { window.__wheel = []; window.addEventListener("wheel", (e) => window.__wheel.push(e.defaultPrevented), {passive: true}); }')
    ctrl_wheel(page, 600)
    check(page.evaluate('() => window.__wheel.every(Boolean) && window.__wheel.length > 0'), 'Ctrl+휠이 브라우저 확대를 막지 않습니다(preventDefault 없음)')
    check(width_of(page) < one * 1.2, 'Ctrl+휠 아래로가 축소하지 않습니다')
    over_timeline(page)
    page.evaluate('() => { window.__plain = []; window.addEventListener("wheel", (e) => window.__plain.push(e.defaultPrevented), {passive: true}); }')
    page.mouse.wheel(0, 40)
    page.wait_for_timeout(150)
    check(page.evaluate('() => window.__plain.every((p) => !p)'), 'Ctrl 없는 휠이 막힙니다')


def limits(env, page, ctx):
    target = pair(env, ctx, '줌 한계')
    fresh_open(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    edge_zoom(page, ZOOM_OUT, 0.1)
    labels = page.evaluate(LABELS_JS)
    check(labels['count'] > 0 and labels['overlaps'] == 0, f'0.1배에서 눈금 숫자가 겹치거나 없습니다: {labels}')
    shot(page, ctx, 'min')
    edge_zoom(page, ZOOM_IN, 16)
    labels = page.evaluate(LABELS_JS)
    check(labels['count'] > 0 and labels['overlaps'] == 0, f'16배에서 눈금 숫자가 겹치거나 없습니다: {labels}')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '16배에서 가로 넘침이 생깁니다')
    page.locator(ZOOM_FIT).click()
    page.wait_for_timeout(150)
    check(page.evaluate(STORED_JS) < 16, '전체 맞춤이 배율을 바꾸지 않습니다')


def no_grid_and_grid(env, page, ctx):
    for grid in (False, True):
        target = pair(env, ctx, f'줌 격자 {grid}', grid)
        fresh_open(env, page, target)
        before = width_of(page)
        page.locator(ZOOM_IN).click()
        page.wait_for_timeout(150)
        check(width_of(page) > before * 1.3, f'격자 {grid} 문서에서 확대가 컷 폭을 늘리지 않습니다: {before} -> {width_of(page)}')


def snap_cross(env, page, ctx):
    target = pair(env, ctx, '교차 스냅')
    open_editor(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    a = cut_of(env, target, 'c_a')
    b = cut_of(env, target, 'c_b')
    ppf = per_frame(page, a)
    length = a['seq_out'] - a['seq_in']
    start = body_center(page, 'c_a')
    hold(page, start, (start[0] + (b['seq_in'] - length - a['seq_in']) * ppf - 3, start[1]))
    line = page.locator('.tl-snap-line')
    check(line.count() == 1, f'끌고 있는 컷의 끝이 다른 트랙 컷 시작 근처인데 스냅 안내선이 없습니다: {line.count()}')
    box = line.bounding_box()
    other = page.locator('[data-cut="c_b"]').bounding_box()
    check(abs(box['x'] - other['x']) <= 2 and box['width'] <= 1.5, f'스냅 안내선이 다른 트랙 컷 시작에 있지 않습니다: {box} / {other}')
    shot(page, ctx, 'mid-end')
    release(page)
    moved = wait_for_cut(env, page, target, 'c_a', lambda c: c['seq_in'] != a['seq_in'], '끝 스냅')
    check(moved['seq_out'] == b['seq_in'] and moved['track'] == 1, f'끝이 다른 트랙 컷 시작에 정확히 붙지 않았습니다: {moved} / {b}')
    page.wait_for_function('() => !document.querySelector(".tl-snap-line")')
    start = body_center(page, 'c_a')
    hold(page, start, (start[0] + (b['seq_out'] - moved['seq_in']) * ppf + 3, start[1]))
    check(page.locator('.tl-snap-line').count() == 1, '시작이 다른 트랙 컷 끝 근처인데 스냅 안내선이 없습니다')
    shot(page, ctx, 'mid-start')
    release(page)
    again = wait_for_cut(env, page, target, 'c_a', lambda c: c['seq_in'] != moved['seq_in'], '시작 스냅')
    check(again['seq_in'] == b['seq_out'], f'시작이 다른 트랙 컷 끝에 정확히 붙지 않았습니다: {again} / {b}')
    far = body_center(page, 'c_a')
    hold(page, far, (far[0] + 200, far[1]))
    check(page.locator('.tl-snap-line').count() == 0, '붙을 곳이 없는데 스냅 안내선이 보입니다')
    release(page)


def snap_beat(env, page, ctx):
    target = build(env, ctx, '박자 스냅', True, [('c_a', 1, 1, (0, 4)), ('c_x', 2, 2, 300)])
    open_editor(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    x = cut_of(env, target, 'c_x')
    ppf = per_frame(page, x)
    tick = page.locator('.tl-ruler .tick').nth(12).bounding_box()['x']
    left = page.locator('[data-cut="c_x"]').bounding_box()['x']
    start = body_center(page, 'c_x')
    hold(page, start, (start[0] + tick - left - 3, start[1]))
    check(page.locator('.tl-snap-line').count() == 1, '박자 마커 근처인데 스냅 안내선이 없습니다')
    release(page)
    moved = wait_for_cut(env, page, target, 'c_x', lambda c: c['seq_in'] != x['seq_in'], '박자 스냅')
    ticks = page.locator('.tl-ruler .tick').evaluate_all('(els) => els.map((el) => parseFloat(el.style.left))')
    check(any(abs(moved['seq_in'] * ppf - t) <= 0.6 for t in ticks), f'컷 시작이 박자 프레임에 붙지 않았습니다: {moved["seq_in"]} (프레임당 {ppf}px)')


def focus_14(env, page, ctx):
    target = pair(env, ctx, '줌 초점')
    fresh_open(env, page, target)
    for sel, label in ((ZOOM_IN, '확대'), (ZOOM_OUT, '축소'), (ZOOM_FIT, '전체 맞춤')):
        page.locator(sel).click()
        page.wait_for_timeout(120)
        check(page.evaluate(ACTIVE_LABEL_JS) == label, f'{label}을 누른 뒤 초점이 단추에 없습니다: {page.evaluate(ACTIVE_LABEL_JS)}')


def tab_esc_15(env, page, ctx):
    target = pair(env, ctx, '줌 Tab Esc')
    fresh_open(env, page, target)
    page.locator('.bfield').last.focus()
    seen = []
    for _ in range(3):
        page.keyboard.press('Tab')
        seen.append(page.evaluate(ACTIVE_LABEL_JS))
    check(seen == ['축소', '확대', '전체 맞춤'], f'Tab 순서가 축소, 확대, 전체 맞춤이 아닙니다: {seen}')
    a = cut_of(env, target, 'c_a')
    b = cut_of(env, target, 'c_b')
    ppf = per_frame(page, a)
    length = a['seq_out'] - a['seq_in']
    start = body_center(page, 'c_a')
    hold(page, start, (start[0] + (b['seq_in'] - length - a['seq_in']) * ppf - 3, start[1]))
    check(page.locator('.tl-snap-line').count() == 1, 'Esc 시험 준비: 스냅 안내선이 없습니다')
    page.keyboard.press('Escape')
    page.wait_for_function('() => !document.querySelector(".tl-snap-line")')
    release(page)
    page.wait_for_timeout(500)
    check(cut_of(env, target, 'c_a') == a, 'Esc로 취소한 스냅 끌기가 문서를 바꿨습니다')


def narrow_16(env, page, ctx):
    target = pair(env, ctx, '줌 좁은 폭')
    fresh_open(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    for _ in range(3):
        page.locator(ZOOM_IN).click()
    page.wait_for_timeout(150)
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 확대 뒤 가로 넘침이 생깁니다')
    for sel in (ZOOM_IN, ZOOM_OUT, ZOOM_FIT):
        box = page.locator(sel).bounding_box()
        check(box['x'] >= 0 and box['x'] + box['width'] <= ctx['width'], f'좁은 폭에서 {sel}가 창 밖에 있습니다: {box}')
    heights = {round(page.locator(sel).bounding_box()['height']) for sel in (ZOOM_IN, ZOOM_OUT, ZOOM_FIT)}
    check(len(heights) == 1, f'줌 단추 높이가 다릅니다: {heights}')


def resize_18(env, page, ctx):
    target = pair(env, ctx, '줌 창 크기')
    fresh_open(env, page, target)
    for _ in range(2):
        page.locator(ZOOM_IN).click()
    page.wait_for_timeout(150)
    zoomed = page.evaluate(STORED_JS)
    page.set_viewport_size({'width': 1100, 'height': 800})
    page.wait_for_timeout(300)
    check(page.evaluate(STORED_JS) == zoomed, '창을 줄이자 배율이 바뀝니다')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '창을 줄이자 가로 넘침이 생깁니다')
    page.set_viewport_size({'width': ctx['width'], 'height': 900})
    page.wait_for_timeout(300)
    check(page.evaluate(STORED_JS) == zoomed and page.locator(ZOOM_IN).is_visible(), '창을 되돌리자 배율이나 단추가 달라집니다')


STATES = [
    ('zoom', zoom, [1440, 1100, 360], ()), ('zoom-limits', limits, [1440], ()), ('zoom-grid-modes', no_grid_and_grid, [1440], ()),
    ('drag-snap-cross', snap_cross, [1440], ()), ('drag-snap-beat', snap_beat, [1440], ()),
    ('zoom-focus-14', focus_14, [1440], ()), ('zoom-tab-esc-15', tab_esc_15, [1440], ()), ('zoom-narrow-16', narrow_16, [360], ()),
    ('zoom-resize-18', resize_18, [1440], ()),
]
