import json

from probe_cut_move import center, drag
from probe_editor import doc, open_editor, select_cut
from probe_keys import batch, seed
from probe_support import check, check_toast_clear
from probe_tracks import HEADS_JS, focus_on, head, heads_become, menu, pick, right_click

REVERTED = '저장하지 못해 되돌렸어요'
FORTH = '1프레임 뒤로 슬립'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
FOCUSED_CUT_JS = '() => document.activeElement?.closest("[data-cut]")?.dataset.cut ?? document.activeElement?.tagName'
SAVING_JS = '() => document.querySelector(".saved").textContent.includes("저장 중")'

TOAST = ({'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 아래 판을 덮는 것은 의도한 겹침'},
         {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})
FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '저장 실패 되돌림을 보이려고 일부러 만든 500 응답'}, *TOAST)
NARROW_CLIP = ({'rule': 'contrast', 'selector': '.clip-body > span', 'why': '대상 밖 기존 결함: 글자 자리보다 좁은 컷의 잘린 글자'},)


def opened(env, page, ctx, name):
    target = seed(env, ctx, name, cuts=2)
    open_editor(env, page, target)
    return target


class Held(list):
    open = False


def hold(page):
    held = Held()
    page.route('**/batch', lambda route: route.continue_() if held.open else held.append(route))
    return held


def release(held):
    held.open = True
    for route in held:
        route.continue_()


def body(page, cut_id):
    return page.locator(f'[data-cut="{cut_id}"] .clip-body')


def start(page, cut_id):
    return int(body(page, cut_id).get_attribute('data-start'))


def stored(env, target, cut_id):
    return next(cut for cut in doc(env, target)['cuts'] if cut['id'] == cut_id)


def saved(page):
    page.wait_for_function(f'() => !({SAVING_JS})()')


def drag_held(env, page, cut_id):
    body(page, cut_id).scroll_into_view_if_needed()
    before = start(page, cut_id)
    held = hold(page)
    with page.expect_request('**/batch'):
        drag(page, center(body(page, cut_id)), 90)
    page.wait_for_timeout(600)
    return held, before, start(page, cut_id)


def drag_keeps(env, page, ctx):
    target = opened(env, page, ctx, '붙잡은 저장에서 끌기')
    held, before, shown = drag_held(env, page, 'k1')
    page.screenshot(path=str(ctx['out'] / f'optimistic-held-{ctx["width"]}.png'))
    check(shown > before, f'저장 응답 전에 컷이 놓은 자리에 남지 않습니다: {before} -> {shown}')
    check(page.evaluate(SAVING_JS) and stored(env, target, 'k1')['seq_in'] == before, '요청을 붙잡았는데 저장 중이 아니거나 이미 저장됐습니다')
    release(held)
    saved(page)
    check(start(page, 'k1') == shown and stored(env, target, 'k1')['seq_in'] == shown, f'저장 뒤 자리가 다릅니다: 화면 {start(page, "k1")}, 서버 {stored(env, target, "k1")["seq_in"]}, 놓은 곳 {shown}')
    check(page.locator('.toast').count() == 0, f'정상 저장에 알림이 뜹니다: {page.locator(".toast").all_inner_texts()}')


def slip_burst(env, page, ctx):
    target = opened(env, page, ctx, '슬립 연타')
    select_cut(page)
    sent, refused = [], []
    page.on('request', lambda request: sent.append(request) if request.url.endswith('/batch') else None)
    page.on('response', lambda response: refused.append(response.status) if response.status >= 400 else None)
    step = page.locator('.step-v')
    before = step.inner_text()
    for _ in range(10):
        page.keyboard.press('Period')
    check(step.inner_text() == '+10f' and before == '0f', f'연타 직후 슬립 값이 10프레임 합이 아닙니다: {before} -> {step.inner_text()}')
    saved(page)
    page.wait_for_timeout(400)
    check(len(sent) <= 2 and not refused, f'슬립 10회가 묶이지 않거나 거절됐습니다: 요청 {len(sent)}, 거절 {refused}')
    check(step.inner_text() == '+10f' and page.locator('.toast').count() == 0, f'저장 뒤 슬립 값이 달라지거나 알림이 뜹니다: {step.inner_text()}')


def save_failed(env, page, ctx):
    target = opened(env, page, ctx, '저장 실패 되돌림')
    held, before, shown = drag_held(env, page, 'k1')
    check(shown > before, f'실패 전에 놓은 자리가 보이지 않습니다: {before} -> {shown}')
    held[0].fulfill(status=500, content_type='application/json', body=json.dumps({'error': 'probe'}))
    page.unroute('**/batch')
    page.locator('.toast', has_text=REVERTED).wait_for()
    saved(page)
    check(start(page, 'k1') == before and stored(env, target, 'k1')['seq_in'] == before, f'실패한 이동이 되돌려지지 않았습니다: {start(page, "k1")} / {before}')
    check_toast_clear(page, ['.stepper button', '.transport button'], '저장 실패')
    check(page.evaluate(NO_OVERFLOW_JS), f'{ctx["width"]}에서 가로 넘침이 있습니다')
    page.screenshot(path=str(ctx['out'] / f'optimistic-reverted-{ctx["width"]}.png'))
    drag(page, center(body(page, 'k1')), 90)
    saved(page)
    check(stored(env, target, 'k1')['seq_in'] > before, '실패 뒤 다시 끌어 저장할 수 없습니다')


def other_writer(env, page, ctx):
    target = opened(env, page, ctx, '남의 편집과 겹침')
    held, before, shown = drag_held(env, page, 'k1')
    batch(env, target, [{'op': 'track.add_video', 'args': {}}])
    heads_become(page, ['V2', 'V1', 'music'], '남의 트랙 추가')
    check(start(page, 'k1') == shown, f'남의 새 판이 오자 미저장 값이 사라집니다: {start(page, "k1")} / {shown}')
    release(held)
    saved(page)
    final = doc(env, target)
    check(stored(env, target, 'k1')['seq_in'] == shown and final.get('video_tracks') == 2, f'두 변경이 모두 남지 않았습니다: {shown} / {final.get("video_tracks")}')
    check(start(page, 'k1') == shown and page.evaluate(HEADS_JS) == ['V2', 'V1', 'music'], '저장 뒤 화면에서 한쪽 변경이 사라집니다')


def focus_14(env, page, ctx):
    target = opened(env, page, ctx, '저장 전 초점')
    held, before, shown = drag_held(env, page, 'k1')
    check(page.evaluate(FOCUSED_CUT_JS) == 'k1', f'14: 끌어 놓은 뒤 초점이 옮긴 컷에 없습니다: {page.evaluate(FOCUSED_CUT_JS)}')
    page.locator('.tl-head.ruler-head').click(button='right', position={'x': 20, 'y': 12})
    pick(menu(page, '트랙 추가'), '비디오 트랙 추가')
    focus_on(page, 'V2', '14: 저장 전 트랙 추가')
    body(page, 'k1').click()
    page.keyboard.press('Delete')
    page.wait_for_function('() => !document.querySelector("[data-cut=k1]")')
    check(page.evaluate(FOCUSED_CUT_JS) == 'k0', f'14: 저장 전에 뺀 컷 옆으로 초점이 가지 않습니다: {page.evaluate(FOCUSED_CUT_JS)}')
    release(held)
    saved(page)
    check([cut['id'] for cut in doc(env, target)['cuts']] == ['k0'], '붙잡은 편집들이 차례로 저장되지 않았습니다')


def keys_15(env, page, ctx):
    opened(env, page, ctx, '저장 전 Tab과 Esc')
    held, before, shown = drag_held(env, page, 'k1')
    right_click(page, 'V1', 'V1 트랙 메뉴')
    page.keyboard.press('Escape')
    page.get_by_role('menu').wait_for(state='detached')
    focus_on(page, 'V1', '15: 저장 중 Esc로 닫은 뒤')
    check(start(page, 'k1') == shown, '15: Esc가 미저장 값을 바꿉니다')
    select_cut(page, 1)
    page.get_by_role('button', name='1프레임 앞으로 슬립').focus()
    page.keyboard.press('Tab')
    check(page.get_by_role('button', name=FORTH).evaluate('el => el === document.activeElement'), '15: 저장 중 Tab 순서가 바뀝니다')
    release(held)
    saved(page)


def narrow_16(env, page, ctx):
    opened(env, page, ctx, '시즌 오프닝 트레일러 가편집 타임라인 재구성 세 번째 판 저장 실패')
    page.route('**/batch', lambda route: route.fulfill(status=500, content_type='application/json', body='{}'))
    body(page, 'k0').click()
    page.keyboard.press('Period')
    page.locator('.toast', has_text=REVERTED).wait_for()
    page.unroute('**/batch')
    saved(page)
    check(page.locator('.step-v').inner_text() == '0f', f'16: 실패한 슬립이 되돌려지지 않았습니다: {page.locator(".step-v").inner_text()}')
    check(page.evaluate(NO_OVERFLOW_JS), '16: 되돌림 알림에서 가로 넘침이 있습니다')
    check_toast_clear(page, ['.transport button'], '16')


def resize_18(env, page, ctx):
    target = opened(env, page, ctx, '저장 중 창 크기')
    held, before, shown = drag_held(env, page, 'k1')
    body(page, 'k1').click()
    opacity = page.get_by_role('textbox', name='불투명도')
    opacity.fill('40')
    opacity.press('Enter')
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(300)
    check(page.evaluate(NO_OVERFLOW_JS), '18: 좁게 바꾸자 가로 스크롤이 생깁니다')
    check(start(page, 'k1') == shown and opacity.input_value() == '40', f'18: 좁은 폭에서 미저장 값이 사라집니다: {start(page, "k1")} / {opacity.input_value()}')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(300)
    check(start(page, 'k1') == shown and opacity.input_value() == '40', '18: 넓게 되돌리자 미저장 값이 사라집니다')
    release(held)
    saved(page)
    final = stored(env, target, 'k1')
    check(final['seq_in'] == shown and final['opacity'] == 0.4, f'18: 저장된 값이 다릅니다: {final["seq_in"]}, {final["opacity"]}')


STATES = [
    ('optimistic-drag-held', drag_keeps, [1440, 360], NARROW_CLIP),
    ('optimistic-slip-burst', slip_burst, [1440, 360], ()),
    ('optimistic-failed-17', save_failed, [1440, 360], (*FAILED, *NARROW_CLIP)),
    ('optimistic-other-writer', other_writer, [1440, 360], (*TOAST, *NARROW_CLIP)),
    ('optimistic-focus-14', focus_14, [1440], ()),
    ('optimistic-keys-15', keys_15, [1440], ()),
    ('optimistic-narrow-16', narrow_16, [360], (*FAILED, *NARROW_CLIP)),
    ('optimistic-resize-18', resize_18, [1440], ()),
]
