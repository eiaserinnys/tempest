import time

from probe_captions import CUES, LONG, NO_OVERFLOW_JS, WORKER, batches, box, found, panel, start, timeline_cue
from probe_cut_move import center
from probe_drag import LIFTED, hold, release
from probe_shorts import wait_server
from probe_support import check, json_route

FAILED = {'rule': 'console-error', 'selector': 'console', 'why': '저장 묶음의 500을 시험에서 일부러 반환'}
TOAST = ({'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 화면 흐름 밖에서 아래 판을 덮는 것은 의도한 겹침'},
         {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})
FOCUSED_JS = '() => document.activeElement?.matches(".clip.cue") ? document.activeElement.dataset.cue : document.activeElement?.tagName'
FRAME_JS = '() => +document.querySelector(".pv-stage").dataset.frame'
TEXT_JS = '''(el) => { const text = el.querySelector(".ell"); const range = document.createRange(); range.setStart(text.firstChild, 0); range.setEnd(text.firstChild, 1);
  const glyph = range.getBoundingClientRect(); const into = el.querySelector(".edge.in")?.getBoundingClientRect(); const out = el.querySelector(".edge.out")?.getBoundingClientRect();
  return {start: glyph.left - el.getBoundingClientRect().left, before: into ? glyph.left - into.right : null,
    after: out ? out.left - (text.getBoundingClientRect().right - parseFloat(getComputedStyle(text).paddingRight)) : null}; }'''


def span(env, target, cue_id):
    cue = found(env, target, cue_id)
    return cue['seq_in'], cue['seq_out']


def per_frame(page, env, target, cue_id):
    cue_in, cue_out = span(env, target, cue_id)
    return timeline_cue(page, cue_id).bounding_box()['width'] / (cue_out - cue_in)


def handle(page, cue_id, edge):
    return timeline_cue(page, cue_id).locator(f'.edge.{edge}')


def grab(page, locator, dx):
    locator.scroll_into_view_if_needed()
    at = center(locator)
    hold(page, at, (at[0] + dx, at[1]))


def drag(page, locator, dx):
    grab(page, locator, dx)
    release(page)


def wait_span(env, target, cue_id, ok, what):
    for _ in range(50):
        if ok(*span(env, target, cue_id)):
            return span(env, target, cue_id)
        time.sleep(0.12)
    raise AssertionError(f'{what}: 저장 문서가 기대한 값이 되지 않았습니다: {span(env, target, cue_id)}')


def drawn_start(page, cue_id):
    return int(timeline_cue(page, cue_id).get_attribute('data-start'))


def pressed(page, cue_id):
    return timeline_cue(page, cue_id).get_attribute('aria-pressed') == 'true'


def clear_of_handles(page, cue_id):
    cue = timeline_cue(page, cue_id)
    cue.scroll_into_view_if_needed()
    resting = cue.evaluate(TEXT_JS)['start']
    cue.click()
    handle(page, cue_id, 'in').wait_for()
    picked = cue.evaluate(TEXT_JS)
    check(picked['before'] >= 3.5 and picked['after'] >= 3.5, f'{cue_id}: 글자와 손잡이 사이가 좁습니다: 앞 {picked["before"]}, 뒤 {picked["after"]}')
    check(abs(picked['start'] - resting) <= 0.5, f'{cue_id}: 고를 때 글자가 밀립니다: {resting} -> {picked["start"]}')


def text_gap(env, page, ctx):
    start(env, page, ctx, '손잡이 글 간격')
    clear_of_handles(page, 't_KO1')
    rows = {'KO': [(30, 200, '첫 눈이 내리던 밤'), (120, 330, '창문을 열었다'), (360, 410, '짧은 자막')], 'EN': CUES['EN']}
    start(env, page, ctx, '겹친 줄 손잡이 간격', rows)
    check('row1' in timeline_cue(page, 't_KO1').get_attribute('class'), '겹친 자막이 둘째 줄에 놓이지 않았습니다')
    for cue_id in ('t_KO0', 't_KO1', 't_KO2'):
        clear_of_handles(page, cue_id)


def move(env, page, ctx):
    target = start(env, page, ctx, '끌어 옮기기')
    ppf = per_frame(page, env, target, 't_KO0')
    check(timeline_cue(page, 't_KO0').evaluate('el => getComputedStyle(el).cursor') == 'grab', '자막 클립 커서가 grab이 아닙니다')
    playhead = page.evaluate(FRAME_JS)
    sent = batches(page)
    drag(page, timeline_cue(page, 't_KO0'), 510 * ppf)
    seq_in, seq_out = wait_span(env, target, 't_KO0', lambda a, b: a != 30, '자막 끌어 옮기기')
    check(abs(seq_in - 540) <= 1 and seq_out - seq_in == 120, f'끈 만큼 같은 길이로 옮겨지지 않았습니다: {seq_in}~{seq_out}')
    page.wait_for_timeout(500)
    check(len(sent) == 1 and [op['op'] for op in sent[0]['ops']] == ['text.update'], f'놓을 때 text.update 묶음 하나가 아닙니다: {sent}')
    op = sent[0]['ops'][0]
    check(sorted(op['args']) == ['seq_in', 'seq_out'] and isinstance(op['expected_rev'], int), f'text.update 인자가 다릅니다: {op}')
    check(not pressed(page, 't_KO0') and panel(page).count() == 0 and page.evaluate(FRAME_JS) == playhead, '끈 뒤에 고르기가 한 번 더 일어났습니다')
    check(found(env, target, 't_KO1')['seq_in'] == 180 and found(env, target, 't_EN0')['seq_in'] == 30, '끌지 않은 자막이 바뀌었습니다')
    page.reload()
    timeline_cue(page, 't_KO0').wait_for()
    check(drawn_start(page, 't_KO0') == seq_in, f'새로고침 뒤 자리가 다릅니다: {drawn_start(page, "t_KO0")} != {seq_in}')
    drag(page, timeline_cue(page, 't_KO0'), -900)
    wait_span(env, target, 't_KO0', lambda a, b: (a, b) == (0, 120), '0 아래로 끌기')


def edges(env, page, ctx):
    target = start(env, page, ctx, '양 끝')
    check(page.locator('.tl-lane.t .edge').count() == 0, '고르지 않은 자막에 손잡이가 있습니다')
    timeline_cue(page, 't_KO1').click()
    check(page.locator('.tl-lane.t .edge').count() == 2 and handle(page, 't_KO1', 'out').count() == 1, '고른 자막에만 양 끝 손잡이가 있어야 합니다')
    check(handle(page, 't_KO1', 'out').evaluate('el => getComputedStyle(el).cursor') == 'ew-resize', '손잡이 커서가 ew-resize가 아닙니다')
    ppf = per_frame(page, env, target, 't_KO1')
    sent = batches(page)
    drag(page, handle(page, 't_KO1', 'out'), 18 * ppf)
    seq_in, seq_out = wait_span(env, target, 't_KO1', lambda a, b: b != 330, '끝 손잡이')
    check(seq_in == 180 and abs(seq_out - 348) <= 1, f'끝 손잡이가 seq_out만 바꾸지 않았습니다: {seq_in}~{seq_out}')
    drag(page, handle(page, 't_KO1', 'in'), 30 * ppf)
    next_in, next_out = wait_span(env, target, 't_KO1', lambda a, b: a != 180, '시작 손잡이')
    check(next_out == seq_out and abs(next_in - 210) <= 1, f'시작 손잡이가 seq_in만 바꾸지 않았습니다: {next_in}~{next_out}')
    page.wait_for_timeout(400)
    check(len(sent) == 2 and all([op['op'] for op in batch['ops']] == ['text.update'] for batch in sent), f'손잡이 두 번이 text.update 두 번이 아닙니다: {sent}')
    handle(page, 't_KO1', 'in').click()
    page.wait_for_timeout(500)
    check(len(sent) == 2 and span(env, target, 't_KO1') == (next_in, next_out), '움직이지 않고 누른 손잡이가 저장했습니다')
    drag(page, handle(page, 't_KO1', 'out'), -900)
    wait_span(env, target, 't_KO1', lambda a, b: (a, b) == (next_in, next_in + 1), '길이 1프레임 아래')


def click(env, page, ctx):
    target = start(env, page, ctx, '누르기')
    sent = batches(page)
    timeline_cue(page, 't_KO1').click()
    box(page).wait_for()
    page.wait_for_function('() => +document.querySelector(".pv-stage").dataset.frame === 180')
    check(pressed(page, 't_KO1') and page.evaluate(FOCUSED_JS) == 't_KO1', '누른 자막이 골라지고 초점이 남아야 합니다')
    drag(page, timeline_cue(page, 't_KO0'), 4)
    page.wait_for_function('() => +document.querySelector(".pv-stage").dataset.frame === 30')
    check(pressed(page, 't_KO0'), 'GRAB_PX 안의 흔들림이 고르기가 아닙니다')
    for cue_id, key, frame in (('t_KO1', 'Enter', 180), ('t_KO2', 'Space', 360)):
        timeline_cue(page, cue_id).focus()
        page.keyboard.press(key)
        page.wait_for_function('f => +document.querySelector(".pv-stage").dataset.frame === f', arg=frame)
        check(pressed(page, cue_id), f'{key}로 자막이 골라지지 않았습니다')
    page.wait_for_timeout(400)
    check(sent == [] and span(env, target, 't_KO0') == (30, 150), f'고르기만 했는데 저장했습니다: {sent}')
    timeline_cue(page, 't_KO1').click()


def undo(env, page, ctx):
    target = start(env, page, ctx, '되돌리기')
    ppf = per_frame(page, env, target, 't_KO0')
    drag(page, timeline_cue(page, 't_KO0'), 510 * ppf)
    wait_span(env, target, 't_KO0', lambda a, b: a != 30, '되돌릴 끌기')
    page.wait_for_function('() => !document.querySelector(".saved")?.textContent.includes("저장 중")')
    page.keyboard.press('Control+z')
    wait_span(env, target, 't_KO0', lambda a, b: (a, b) == (30, 150), '되돌리기 한 번')
    page.wait_for_function('() => document.querySelector(`.clip.cue[data-cue="t_KO0"]`).dataset.start === "30"')


def holding(env, page, ctx):
    target = start(env, page, ctx, '끄는 중')
    ppf = per_frame(page, env, target, 't_KO0')
    grab(page, timeline_cue(page, 't_KO0'), (420 - 30) * ppf + 3)
    ghost = page.locator('.tl-lane.t[data-lang="KO"] .clip-ghost')
    check(ghost.count() == 1 and page.locator('.clip-ghost').count() == 1, '자막 줄에 유령 하나가 아닙니다')
    check('lifted' in timeline_cue(page, 't_KO0').get_attribute('class'), '끄는 자막이 들린 모양이 아닙니다')
    check(page.locator('.tl-snap-line').count() == 1, '다른 언어 자막의 끝에 붙지 않았습니다')
    at = center(timeline_cue(page, 't_KO0'))
    page.mouse.move(at[0] + (480 - 30) * ppf + 3, at[1], steps=6)
    line = page.locator('.tl-snap-line')
    check(line.count() == 1, '같은 언어 자막의 끝에 붙지 않았습니다')
    lane = page.locator('.tl-lane.t[data-lang="KO"]').bounding_box()
    check(abs(line.bounding_box()['x'] - lane['x'] - 480 * ppf) <= 1.5 and abs(ghost.bounding_box()['x'] - lane['x'] - 480 * ppf) <= 1.5, '스냅 선과 유령이 붙은 자리에 있지 않습니다')
    check(span(env, target, 't_KO0') == (30, 150), '끄는 동안 저장했습니다')


def esc_tab_15(env, page, ctx):
    target = start(env, page, ctx, '끌기 중 Esc')
    ppf = per_frame(page, env, target, 't_KO0')
    sent = batches(page)
    grab(page, timeline_cue(page, 't_KO0'), 300 * ppf)
    check(page.locator('.clip-ghost').count() == 1, '끄는 동안 유령이 없습니다')
    page.keyboard.press('Escape')
    page.wait_for_function('() => !document.querySelector(".clip-ghost") && !document.querySelector(".clip.lifted")')
    release(page)
    page.wait_for_timeout(600)
    check(sent == [] and drawn_start(page, 't_KO0') == 30 and not pressed(page, 't_KO0'), f'Esc로 취소한 끌기가 저장하거나 골랐습니다: {sent}')
    timeline_cue(page, 't_KO1').click()
    grab(page, handle(page, 't_KO1', 'out'), 18 * ppf)
    page.keyboard.press('Escape')
    release(page)
    page.wait_for_timeout(600)
    check(sent == [] and span(env, target, 't_KO1') == (180, 330), 'Esc로 취소한 손잡이 끌기가 저장했습니다')
    check(panel(page).count() == 1 and pressed(page, 't_KO1'), '끌기를 취소한 Esc가 자막 칸까지 닫았습니다')
    timeline_cue(page, 't_KO0').focus()
    order = []
    for _ in range(2):
        page.keyboard.press('Tab')
        order.append(page.evaluate(FOCUSED_JS))
    check(order == ['t_KO1', 't_KO2'], f'Tab이 자막을 시간 순서로 지나지 않거나 손잡이에 멈춥니다: {order}')
    page.keyboard.press('Escape')
    panel(page).wait_for(state='detached')


def focus_14(env, page, ctx):
    target = start(env, page, ctx, '끈 뒤 초점')
    ppf = per_frame(page, env, target, 't_KO0')
    drag(page, timeline_cue(page, 't_KO0'), 510 * ppf)
    wait_span(env, target, 't_KO0', lambda a, b: a != 30, '초점 시험 끌기')
    page.wait_for_function('() => document.activeElement?.matches(`.clip.cue[data-cue="t_KO0"]`)')
    timeline_cue(page, 't_KO1').click()
    drag(page, handle(page, 't_KO1', 'out'), 18 * ppf)
    wait_span(env, target, 't_KO1', lambda a, b: b != 330, '초점 시험 손잡이')
    page.wait_for_function('() => document.activeElement?.matches(`.clip.cue[data-cue="t_KO1"]`)')


def nudge(env, page, ctx):
    target = start(env, page, ctx, '프레임 이동')
    timeline_cue(page, 't_KO1').click()
    page.wait_for_function('() => +document.querySelector(".pv-stage").dataset.frame === 180')
    page.keyboard.press('Control+ArrowRight')
    wait_server(lambda: span(env, target, 't_KO1'), (181, 331), 'Ctrl+오른쪽 화살표')
    check(page.evaluate(FRAME_JS) == 180 and page.evaluate(FOCUSED_JS) == 't_KO1', 'Ctrl+화살표가 재생 머리를 옮기거나 초점을 잃었습니다')
    page.keyboard.press('Control+ArrowRight')
    page.keyboard.press('Control+ArrowRight')
    wait_server(lambda: span(env, target, 't_KO1'), (183, 333), '이어 누른 Ctrl+오른쪽 화살표')
    page.evaluate('() => document.activeElement.blur()')
    page.keyboard.press('Meta+ArrowLeft')
    wait_server(lambda: span(env, target, 't_KO1'), (182, 332), '초점 밖 Cmd+왼쪽 화살표')


def worker(env, page, ctx):
    page.route('**/api/me', json_route(200, WORKER))
    target = start(env, page, ctx, '작업자 끌기')
    ppf = per_frame(page, env, target, 't_KO0')
    sent = batches(page)
    grab(page, timeline_cue(page, 't_KO0'), 300 * ppf)
    check(page.locator('.clip-ghost').count() == 0 and page.locator('.clip.lifted').count() == 0, '작업자 창에서 자막이 끌립니다')
    release(page)
    box(page).wait_for()
    check(pressed(page, 't_KO0') and page.locator('.tl-lane.t .edge').count() == 0, '작업자 창은 손잡이 없이 고르기만 되어야 합니다')
    page.keyboard.press('Control+ArrowRight')
    page.wait_for_timeout(600)
    check(sent == [] and span(env, target, 't_KO0') == (30, 150), f'작업자 창이 자막을 저장했습니다: {sent}')


def error_17(env, page, ctx):
    target = start(env, page, ctx, '끌기 저장 실패')
    ppf = per_frame(page, env, target, 't_KO0')
    page.route('**/batch', json_route(500, {'error': 'Internal Server Error'}))
    drag(page, timeline_cue(page, 't_KO0'), 510 * ppf)
    page.locator('.toast', has_text='저장하지 못해 되돌렸어요').wait_for()
    page.wait_for_function('() => document.querySelector(`.clip.cue[data-cue="t_KO0"]`).dataset.start === "30"')
    check(span(env, target, 't_KO0') == (30, 150), '실패한 끌기가 문서를 바꿨습니다')
    page.screenshot(path=str(ctx['out'] / f'cue-drag-save-error-{ctx["width"]}.png'))
    page.unroute('**/batch')
    drag(page, timeline_cue(page, 't_KO0'), 510 * ppf)
    wait_span(env, target, 't_KO0', lambda a, b: a != 30, '실패 뒤 다시 끌기')


def narrow_16(env, page, ctx):
    rows = {'KO': [(30, 150, LONG * 2), (180, 330, 'https://tempest.example/' + 'a' * 80)], 'EN': CUES['EN']}
    target = start(env, page, ctx, '좁은 폭 끌기', rows)
    ppf = per_frame(page, env, target, 't_KO0')
    clear_of_handles(page, 't_KO1')
    clear_of_handles(page, 't_KO0')
    drag(page, timeline_cue(page, 't_KO0'), 90)
    seq_in, seq_out = wait_span(env, target, 't_KO0', lambda a, b: a != 30, '좁은 폭 끌기')
    check(seq_out - seq_in == 120 and abs(seq_in - 30 - 90 / ppf) <= 7, f'좁은 폭에서 끈 만큼 옮겨지지 않았습니다: {seq_in}~{seq_out}')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')
    page.locator('.tl-heads').scroll_into_view_if_needed()


def resize_18(env, page, ctx):
    target = start(env, page, ctx, '끌기 창 크기')
    timeline_cue(page, 't_KO0').click()
    for width, height in ((1100, 800), (360, 800), (1440, 900)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(300)
        check(pressed(page, 't_KO0') and page.locator('.tl-lane.t .edge').count() == 2, f'{width}: 고른 자막이나 손잡이가 사라졌습니다')
        check(page.evaluate(NO_OVERFLOW_JS), f'{width}: 가로 넘침이 생깁니다')
        before = span(env, target, 't_KO0')
        ppf = per_frame(page, env, target, 't_KO0')
        drag(page, handle(page, 't_KO0', 'out'), 14)
        after = wait_span(env, target, 't_KO0', lambda a, b: b != before[1], f'{width} 끝 손잡이')
        check(after[0] == before[0] and abs(after[1] - before[1] - 14 / ppf) <= 1, f'{width}: 창을 바꾼 뒤 끈 폭이 다릅니다: {before} -> {after}')


STATES = [
    ('cue-drag-move', move, [1440], ()),
    ('cue-drag-edges', edges, [1440], ()),
    ('cue-drag-click', click, [1440], ()),
    ('cue-drag-undo', undo, [1440], ()),
    ('cue-drag-holding', holding, [1440], LIFTED),
    ('cue-drag-focus-14', focus_14, [1440], ()),
    ('cue-drag-esc-tab-15', esc_tab_15, [1440], ()),
    ('cue-drag-narrow-16', narrow_16, [360], ()),
    ('cue-drag-text-gap', text_gap, [1440, 360], ()),
    ('cue-drag-error-17', error_17, [1440], (FAILED, *TOAST)),
    ('cue-drag-resize-18', resize_18, [1440], ()),
    ('cue-drag-nudge', nudge, [1440], ()),
    ('cue-drag-worker', worker, [1440], ()),
]
