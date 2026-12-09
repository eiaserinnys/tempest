import math
import time
from fractions import Fraction

from probe_drag import body_center, cut_of, hold, per_frame, release, version, wait_for_cut
from probe_editor import doc, open_editor, settle
from probe_support import check, json_route

FRAME = Fraction(1001, 60000)
PROXY_FPS = 25
START = 1200
LENGTH = 180
SEQ_IN = 120
STEP = 30
INSPECTOR = '고른 컷'
BAR_JS = '() => [...document.querySelectorAll(\'[data-cut="c_slip"] img:not([hidden])\')].map((n) => n.getAttribute("src"))'
LOADED_JS = '() => [...document.querySelectorAll(\'[data-cut="c_slip"] img\')].every((n) => n.complete && n.naturalWidth > 0) && document.querySelectorAll(\'[data-cut="c_slip"] img[data-tile]\').length > 1'
TILES_JS = '() => [...document.querySelectorAll(".clip.cut img")].every((n) => n.complete && n.naturalWidth > 0)'
PREVIEW_JS = '([frame, time]) => { const v = document.querySelector(".pv-video.on"); return document.querySelector(".pv-stage").dataset.frame === frame && v && !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - time) < 0.021; }'
FOCUSED_JS = '() => document.activeElement.closest("[data-cut]")?.dataset.cut ?? document.activeElement.tagName'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
SHOWN_JS = '() => [document.querySelector(".pv-stage").dataset.frame, (document.querySelector(".pv-text")?.dataset.cues ?? "").split(" ").filter(Boolean).sort()]'
SHOWING_JS = f'([frame, cues]) => JSON.stringify(({SHOWN_JS})()) === JSON.stringify([frame, cues])'
SLIPPED_JS = '(was) => document.querySelector(".insp dd.row .step-v") && document.querySelector(".insp dd.row .step-v").textContent !== was'
SAVE_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '저장 실패 안내를 보이려고 일부러 만든 500 응답'},
               {'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 화면 흐름 밖에서 아래 판을 덮는 것은 의도한 겹침'},
               {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})


def t(frames):
    value = frames * FRAME
    return {'num': value.numerator, 'den': value.denominator}


def secs(value):
    return Fraction(value['num'], value['den'])


def batch(env, target, ops):
    base = version(env, target)
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': base, 'batch_id': f'slip-drag-{time.time_ns()}', 'ops': ops})


def stage(env, ctx, name, start=START, lead=0):
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '슬립 끌기 시험')
    reel = env.seed.media(target, '북쪽 항구 추격전 원본.mp4', reel=60)
    song = env.seed.media(target, '파도와 갈매기.wav', 'music', (env.seed.fixtures / 'theme.wav').read_bytes())

    def cut(cut_id, first, length, seq_in):
        return {'op': 'cut.add', 'args': {'id': cut_id, 'media': reel['id'], 'src_in_t': t(first), 'src_out_t': t(first + length), 'seq_in': seq_in}}

    batch(env, target, [cut('c_head', 2400, 60, 0), cut('c_slip', start, LENGTH, SEQ_IN)])
    end = cut_of(env, target, 'c_slip')['seq_out']
    batch(env, target, [
        {'op': 'audio.set_track', 'args': {'track': 'sfx', 'kind': 'sfx'}},
        {'op': 'audio.add_clip', 'args': {'id': 'a_sync', 'track': 'sfx', 'media': reel['id'], 'seq_in': SEQ_IN - lead, 'seq_out': end, 'src_in_t': t(start - lead)}},
        {'op': 'audio.add_clip', 'args': {'id': 'a_other', 'track': 'music', 'media': song['id'], 'seq_in': 0, 'seq_out': 600, 'src_in_t': t(300)}},
    ])
    return target


def clips(env, target):
    return {clip['id']: clip for clip in doc(env, target)['audio']['clips']}


def stored(env, target):
    view = doc(env, target)
    return view['cuts'], view['audio']['clips']


def opened(env, page, target, zoom=3):
    page.add_init_script(f'localStorage.setItem("tempest.timeline.zoom", "{zoom}")')
    open_editor(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    page.wait_for_function(TILES_JS)
    page.wait_for_function('() => document.querySelector(".pv-video.on")')


def grab(page, env, target, frames, mod='Control'):
    start = body_center(page, 'c_slip')
    end = (start[0] + frames * per_frame(page, cut_of(env, target, 'c_slip')), start[1])
    hold(page, start, end, mod=mod)
    return end


def value(page):
    return page.get_by_role('complementary', name=INSPECTOR).locator('dd.row .step-v')


def wait_value(page, frames):
    page.wait_for_function('(text) => document.querySelector(".insp dd.row .step-v")?.textContent === text', arg=f'{frames}f', timeout=5000)


def proxy_time(frames):
    return math.floor(float(frames * FRAME) * PROXY_FPS + 1e-6) / PROXY_FPS


def check_source(env, target, first, sound, what):
    cut, found = cut_of(env, target, 'c_slip'), clips(env, target)
    check(secs(cut['src_in_t']) == first * FRAME and secs(cut['src_out_t']) == (first + LENGTH) * FRAME, f'{what}: 컷 원본 구간이 {first}프레임 시작이 아닙니다: {cut["src_in_t"]} {cut["src_out_t"]}')
    check(secs(found['a_sync']['src_in_t']) == sound * FRAME, f'{what}: 동기 소리 원본 시작이 {sound}프레임이 아닙니다: {found["a_sync"]["src_in_t"]}')


def save(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기')
    opened(env, page, target)
    page.wait_for_function(LOADED_JS)
    before, base = stored(env, target), version(env, target)
    cut = cut_of(env, target, 'c_slip')
    box = page.locator('[data-cut="c_slip"]').bounding_box()
    pictures = page.evaluate(BAR_JS)
    grab(page, env, target, STEP)
    wait_value(page, START - STEP)
    page.wait_for_function(PREVIEW_JS, arg=[str(SEQ_IN), proxy_time(START - STEP)], timeout=10000)
    page.wait_for_function(LOADED_JS)
    check(version(env, target) == base and stored(env, target) == before, '놓기 전에 저장 문서가 바뀌었습니다')
    check(page.locator('[data-cut="c_slip"]').bounding_box() == box, f'끄는 동안 컷 위치나 폭이 바뀌었습니다: {box} -> {page.locator("[data-cut=c_slip]").bounding_box()}')
    check(page.evaluate(BAR_JS) != pictures, '끄는 동안 컷 썸네일이 그대로입니다')
    body = page.locator('[data-cut="c_slip"] .clip-body')
    check(body.evaluate('el => getComputedStyle(el).cursor') == 'ew-resize', '끄는 동안 커서가 좌우 화살표가 아닙니다')
    check(body.get_attribute('aria-pressed') == 'true', '끄는 컷이 고른 상태가 아닙니다')
    check(page.locator('.clip-ghost, .clip.lifted, .tl-newtrack').count() == 0, '슬립 끌기에 이동용 유령이나 새 트랙 띠가 보입니다')
    page.screenshot(path=str(ctx['out'] / f'{ctx["name"]}-mid-{ctx["width"]}.png'))
    release(page, mod='Control')
    wait_for_cut(env, page, target, 'c_slip', lambda c: c['src_in_t'] != cut['src_in_t'], '슬립 끌기 놓기')
    settle(page)
    after = cut_of(env, target, 'c_slip')
    check((after['seq_in'], after['seq_out']) == (cut['seq_in'], cut['seq_out']), f'슬립이 타임라인 위치를 바꿨습니다: {after}')
    check_source(env, target, START - STEP, START - STEP, '놓은 뒤')
    check(clips(env, target)['a_other'] == {c['id']: c for c in before[1]}['a_other'], '다른 소리 클립이 바뀌었습니다')
    check(version(env, target) == base + 1, f'끌기 한 번이 묶음 하나가 아닙니다: 판 {base} -> {version(env, target)}')
    wait_value(page, START - STEP)
    page.keyboard.press('Control+z')
    wait_for_cut(env, page, target, 'c_slip', lambda c: c['src_in_t'] == cut['src_in_t'], '되돌리기 한 번')
    settle(page)
    check_source(env, target, START, START, '되돌리기 한 번 뒤')
    wait_value(page, START)


def limit(env, page, ctx):
    target = stage(env, ctx, '슬립 원본 앞 끝', start=60, lead=30)
    opened(env, page, target)
    refused = []
    page.on('response', lambda response: refused.append(response.status) if response.url.endswith('/batch') and response.status >= 400 else None)
    grab(page, env, target, 150, mod='Meta')
    wait_value(page, 30)
    release(page, mod='Meta')
    wait_for_cut(env, page, target, 'c_slip', lambda c: secs(c['src_in_t']) != 60 * FRAME, '원본 앞 끝 너머로 끌기')
    settle(page)
    check_source(env, target, 30, 0, '원본 앞 끝')
    check(not refused and page.locator('.toast').count() == 0, f'원본 끝에서 거절이나 알림이 났습니다: {refused}, 알림 {page.locator(".toast").count()}')


def escape(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기 취소')
    opened(env, page, target)
    page.wait_for_function(LOADED_JS)
    page.locator('[data-cut="c_slip"] .clip-body').click()
    wait_value(page, START)
    before, base, pictures = stored(env, target), version(env, target), page.evaluate(BAR_JS)
    grab(page, env, target, STEP)
    wait_value(page, START - STEP)
    page.wait_for_function(LOADED_JS)
    check(page.evaluate(BAR_JS) != pictures, '끄는 동안 컷 썸네일이 그대로입니다')
    page.keyboard.press('Escape')
    wait_value(page, START)
    page.wait_for_function(f'(was) => JSON.stringify(({BAR_JS})()) === JSON.stringify(was)', arg=pictures, timeout=5000)
    release(page, mod='Control')
    page.wait_for_timeout(600)
    check(version(env, target) == base and stored(env, target) == before, 'Esc로 취소한 슬립이 저장됐습니다')
    check(value(page).count() == 1, 'Esc 한 번이 끌기 취소와 함께 고르기까지 풀었습니다')


def preview(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기 미리보기')
    opened(env, page, target)
    clock = page.locator('.pv-head .tc')
    check(page.locator('.pv-stage').get_attribute('data-frame') == '0' and clock.inner_text() == '00:00:00:00', '시작 재생 헤드가 컷 밖의 0프레임이 아닙니다')
    head = page.locator('.tl-playhead').bounding_box()
    grab(page, env, target, STEP)
    page.wait_for_function(PREVIEW_JS, arg=[str(SEQ_IN), proxy_time(START - STEP)], timeout=10000)
    check(clock.inner_text() == '00:00:00:00' and page.locator('.tl-playhead').bounding_box() == head, '끄는 동안 재생 헤드가 옮겨졌습니다')
    release(page, mod='Control')
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.frame === "0"')
    check(clock.inner_text() == '00:00:00:00' and page.locator('.tl-playhead').bounding_box() == head, '놓은 뒤 재생 헤드가 바뀌었습니다')
    wait_for_cut(env, page, target, 'c_slip', lambda c: secs(c['src_in_t']) == (START - STEP) * FRAME, '미리보기 시험의 저장')
    settle(page)
    ruler = page.locator('.tl-ruler').bounding_box()
    page.mouse.click(ruler['x'] + (SEQ_IN + 60) * per_frame(page, cut_of(env, target, 'c_slip')), ruler['y'] + ruler['height'] / 2)
    inside = int(page.locator('.pv-stage').get_attribute('data-frame'))
    check(SEQ_IN < inside < SEQ_IN + LENGTH, f'재생 헤드를 컷 안에 놓지 못했습니다: {inside}')
    grab(page, env, target, STEP)
    page.wait_for_function(PREVIEW_JS, arg=[str(inside), proxy_time(START - 2 * STEP + inside - SEQ_IN)], timeout=10000)
    page.keyboard.press('Escape')
    release(page, mod='Control')


def focus_14(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기 초점')
    opened(env, page, target)
    base = version(env, target)
    start = body_center(page, 'c_slip')
    hold(page, start, start, mod='Control')
    release(page, mod='Control')
    page.wait_for_function('(frame) => document.querySelector(".pv-stage").dataset.frame === frame', arg=str(SEQ_IN))
    wait_value(page, START)
    page.wait_for_timeout(400)
    check(version(env, target) == base, '움직이지 않은 Ctrl 누름이 문서를 바꿨습니다')
    page.get_by_role('searchbox', name='파일 찾기').focus()
    grab(page, env, target, STEP)
    release(page, mod='Control')
    wait_value(page, START - STEP)
    check(page.evaluate(FOCUSED_JS) == 'c_slip', f'슬립 끌기 뒤 초점이 그 컷에 없습니다: {page.evaluate(FOCUSED_JS)}')
    page.keyboard.press('Comma')
    wait_value(page, START - STEP - 1)
    wait_for_cut(env, page, target, 'c_slip', lambda c: secs(c['src_in_t']) == (START - STEP - 1) * FRAME, '끌기 뒤 쉼표')
    settle(page)
    check_source(env, target, START - STEP - 1, START - STEP - 1, '끌기 뒤 쉼표')


def tab_15(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기 Tab')
    opened(env, page, target)
    grab(page, env, target, STEP)
    wait_value(page, START - STEP)
    page.keyboard.press('Escape')
    release(page, mod='Control')
    wait_value(page, START)
    page.keyboard.press('Tab')
    seen = page.evaluate('() => { const el = document.activeElement; const box = el.getBoundingClientRect(); return [el.closest(".tl") !== null, box.width > 0 && box.height > 0]; }')
    check(seen == [True, True], f'끌기를 취소한 뒤 Tab이 타임라인의 보이는 요소로 가지 않습니다: {seen}')
    page.keyboard.press('Escape')
    check(page.locator('.clip.cut.on').count() == 0 and value(page).count() == 0, '끌기를 마친 뒤의 Esc가 전처럼 고르기를 풀지 않습니다')


def narrow_16(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기 좁은 폭')
    opened(env, page, target, zoom=1)
    before = cut_of(env, target, 'c_slip')
    box = page.locator('[data-cut="c_slip"]').bounding_box()
    grab(page, env, target, STEP)
    page.wait_for_function('(text) => document.querySelector(".insp dd.row .step-v")?.textContent !== text && document.querySelector(".insp dd.row .step-v")', arg=f'{START}f')
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭에서 끄는 동안 가로 넘침이 생깁니다')
    mid = page.locator('[data-cut="c_slip"]').bounding_box()
    check(mid['width'] == box['width'], '좁은 폭에서 끄는 동안 컷 폭이 바뀌었습니다')
    check(abs(mid['y'] - box['y']) <= 1, f'좁은 폭에서 컷을 고르며 끄는 컷이 손 밑에서 밀려났습니다: {box["y"]} -> {mid["y"]}')
    page.wait_for_function('(frame) => document.querySelector(".pv-stage").dataset.frame === frame', arg=str(SEQ_IN))
    page.screenshot(path=str(ctx['out'] / f'{ctx["name"]}-mid-{ctx["width"]}.png'))
    release(page, mod='Control')
    after = wait_for_cut(env, page, target, 'c_slip', lambda c: c['src_in_t'] != before['src_in_t'], '좁은 폭 슬립 끌기')
    settle(page)
    moved = (secs(before['src_in_t']) - secs(after['src_in_t'])) / FRAME
    check(abs(moved - STEP) <= 1, f'좁은 폭에서 끈 거리가 {STEP}프레임이 아닙니다: {moved}')
    check_source(env, target, START - moved, START - moved, '좁은 폭')
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭에서 놓은 뒤 가로 넘침이 생깁니다')


def error_17(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기 저장 실패')
    opened(env, page, target)
    before = stored(env, target)
    route = f'**/api/projects/{target["id"]}/batch'
    page.route(route, json_route(500, {'error': 'probe'}))
    grab(page, env, target, STEP)
    release(page, mod='Control')
    page.locator('.toast').get_by_text('저장하지 못해 되돌렸어요').wait_for()
    wait_value(page, START)
    check(stored(env, target) == before, '저장에 실패했는데 문서가 바뀌었습니다')
    page.screenshot(path=str(ctx['out'] / f'{ctx["name"]}-{ctx["width"]}.png'))
    page.unroute(route)
    grab(page, env, target, STEP)
    release(page, mod='Control')
    wait_for_cut(env, page, target, 'c_slip', lambda c: secs(c['src_in_t']) == (START - STEP) * FRAME, '실패 뒤 다시 끌기')


def resize_18(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기 창 크기')
    opened(env, page, target)
    grab(page, env, target, STEP)
    release(page, mod='Control')
    wait_value(page, START - STEP)
    for width, height in ((360, 900), (1440, 1000)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(300)
        check(page.evaluate(NO_OVERFLOW_JS), f'{width} 폭에서 가로 넘침이 생깁니다')
        check(value(page).inner_text() == f'{START - STEP}f', f'{width} 폭으로 바꾸자 고른 컷의 슬립 값이 사라졌습니다')
    page.locator('.tl').scroll_into_view_if_needed()
    grab(page, env, target, -STEP)
    release(page, mod='Control')
    wait_for_cut(env, page, target, 'c_slip', lambda c: secs(c['src_in_t']) == START * FRAME, '창 크기를 되돌린 뒤 끌기')


def overlay(env, page, ctx):
    target = stage(env, ctx, '슬립 끌기 자막')
    cues = (('t_first', 'caption', 0, 60, '첫 컷에만 있는 자막'), ('t_title', 'title', 0, 60, '첫 컷 제목'),
            ('t_start', 'caption', SEQ_IN, SEQ_IN + 30, '끄는 컷 첫 프레임 자막'), ('t_inside', 'caption', SEQ_IN + 30, SEQ_IN + LENGTH, '끄는 컷 안쪽 자막'))
    batch(env, target, [{'op': 'text.add', 'args': {'id': i, 'lang': 'KO', 'slot': slot, 'seq_in': first, 'seq_out': last, 'text': words}} for i, slot, first, last, words in cues])
    opened(env, page, target, zoom=1 if ctx['width'] == 360 else 3)
    head = ['0', ['t_first', 't_title']]
    page.wait_for_function(SHOWING_JS, arg=head)
    clock, playhead = page.locator('.pv-head .tc'), page.locator('.tl-playhead')

    def where():
        box = playhead.bounding_box()
        ruler = page.locator('.tl-ruler').bounding_box()
        return clock.inner_text(), box['x'] - ruler['x']

    def drag(was):
        grab(page, env, target, STEP)
        page.wait_for_function(SLIPPED_JS, arg=was)
        page.wait_for_timeout(300)

    def cancel():
        page.keyboard.press('Escape')
        release(page, mod='Control')

    still = where()
    drag(f'{START}f')
    mid = page.evaluate(SHOWN_JS)
    page.screenshot(path=str(ctx['out'] / f'{ctx["name"]}-mid-{ctx["width"]}.png'))
    check(mid == [str(SEQ_IN), ['t_start']], f'재생 헤드가 컷 밖일 때 끄는 동안의 글이 컷 첫 프레임의 것이 아닙니다: {mid}')
    check(where() == still, f'끄는 동안 시계나 재생 헤드가 바뀌었습니다: {still} -> {where()}')
    cancel()
    page.wait_for_function(SHOWING_JS, arg=head)
    drag(f'{START}f')
    release(page, mod='Control')
    page.wait_for_function(SHOWING_JS, arg=head)
    check(where() == still, f'놓은 뒤 시계나 재생 헤드가 바뀌었습니다: {still} -> {where()}')
    wait_for_cut(env, page, target, 'c_slip', lambda c: secs(c['src_in_t']) != START * FRAME, '자막 시험의 저장')
    settle(page)
    page.locator('.tl').scroll_into_view_if_needed()
    page.locator('[data-cut="c_slip"] .clip-body').click()
    page.wait_for_function(SHOWING_JS, arg=mid)
    page.locator('.tl').scroll_into_view_if_needed()
    ruler = page.locator('.tl-ruler').bounding_box()
    page.mouse.click(ruler['x'] + (SEQ_IN + 60) * per_frame(page, cut_of(env, target, 'c_slip')), ruler['y'] + ruler['height'] / 2)
    page.wait_for_function('(first) => Number(document.querySelector(".pv-stage").dataset.frame) > first', arg=SEQ_IN + 30)
    inside = page.evaluate(SHOWN_JS)
    check(inside[1] == ['t_inside'], f'재생 헤드를 컷 안쪽 자막에 놓지 못했습니다: {inside}')
    still = where()
    drag(value(page).inner_text())
    check(page.evaluate(SHOWN_JS) == inside, f'재생 헤드가 컷 안일 때 끄는 동안의 글이 재생 헤드의 것이 아닙니다: {page.evaluate(SHOWN_JS)}')
    check(where() == still, '컷 안에서 끄는 동안 시계나 재생 헤드가 바뀌었습니다')
    cancel()
    page.wait_for_function(SHOWING_JS, arg=inside)


STATES = [
    ('slip-drag-save', save, [1440], ()), ('slip-drag-limit', limit, [1440], ()), ('slip-drag-esc', escape, [1440], ()),
    ('slip-drag-preview', preview, [1440], ()), ('slip-drag-focus-14', focus_14, [1440], ()), ('slip-drag-tab-15', tab_15, [1440], ()),
    ('slip-drag-narrow-16', narrow_16, [360], ()), ('slip-drag-error-17', error_17, [1440], SAVE_FAILED), ('slip-drag-resize-18', resize_18, [1440], ()),
    ('slip-drag-text', overlay, [1440, 360], ()),
]
