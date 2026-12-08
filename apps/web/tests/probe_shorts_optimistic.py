import json

from probe_optimistic import CONTROLS, FAILED, NO_OVERFLOW_JS, REVERTED, SAVING_JS, TOAST, hold, release, saved
from probe_shorts import cue, cut, open_shorts, radio
from probe_shorts_seed import AGENT, Shorts
from probe_support import LONG_TITLE, check, check_toast_clear, json_route

NEW_TEXT = '붙잡은 동안 고친 자막'
FIRST_CUE = '창문을 열자 눈이 쏟아졌다'
CONFLICT_WORDS = '다른 곳에서 먼저 고쳐서'
FOCUS_JS = '() => `${document.activeElement?.tagName} ${document.activeElement?.className} ${document.activeElement?.getAttribute("aria-label") ?? ""} ${document.activeElement?.textContent?.slice(0, 40) ?? ""}`'
FOCUSED_JS = 'el => el === document.activeElement'


def opened(env, page, ctx, name):
    s = Shorts(env)
    target = s.project(ctx, name)
    open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    return s, target


def field(page, axis='가로'):
    return page.get_by_label(f'중심 {axis}', exact=True)


def center(page, value):
    radio(page, '고칠 것', '배치')
    field(page).fill(value)
    field(page).press('Enter')


def caption(page, text, current=FIRST_CUE):
    radio(page, '고칠 것', '자막')
    page.locator('.cue-row', has_text=current).click()
    box = page.get_by_role('textbox', name='자막 문구')
    box.fill(text)
    box.press('Enter')


def row(page):
    return page.locator('.cut-row').nth(1).inner_text()


def stored(s, target):
    return cut(s, target, 'c_seed1')['motion']['pos'][0], cue(s, target, 't_cap1')['text']


def refuse(page, held):
    held.open = True
    held[0].fulfill(status=500, content_type='application/json', body=json.dumps({'error': 'probe'}))
    page.locator('.toast', has_text=REVERTED).wait_for()
    saved(page)


def held_edits(env, page, ctx):
    s, target = opened(env, page, ctx, '붙잡은 저장')
    held = hold(page)
    with page.expect_request('**/batch'):
        center(page, '0.30')
    center(page, '0.35')
    caption(page, NEW_TEXT)
    check('0.35' in row(page), f'저장 응답 전에 중심값이 컷 목록에 남지 않습니다: {row(page)!r}')
    check(page.locator('.cue-row', has_text=NEW_TEXT).count() == 1, '저장 응답 전에 고친 자막이 목록에 없습니다')
    check(page.evaluate(SAVING_JS) and stored(s, target) == (0.5, FIRST_CUE), f'요청을 붙잡았는데 저장 중이 아니거나 이미 저장됐습니다: {stored(s, target)}')
    s.batch(target, [{'op': 'text.add', 'args': {'id': 't_other', 'lang': 'KO', 'seq_in': 180, 'seq_out': 220, 'text': '남이 더한 자막', 'slot': 'caption'}}], headers=AGENT, tag='other')
    page.locator('.cue-row', has_text='남이 더한 자막').wait_for()
    check('0.35' in row(page) and page.locator('.cue-row', has_text=NEW_TEXT).count() == 1, f'남의 새 판이 오자 미저장 값이 사라집니다: {row(page)!r}')
    check(page.locator('.toast').count() == 0, f'남의 새 판에 알림이 뜹니다: {page.locator(".toast").all_inner_texts()}')
    page.evaluate('() => scrollTo(0, 0)')
    page.screenshot(path=str(ctx['out'] / f'shorts-held-{ctx["width"]}.png'))
    release(held)
    saved(page)
    check(stored(s, target) == (0.35, NEW_TEXT), f'붙잡은 편집이 저장되지 않았습니다: {stored(s, target)}')
    check('0.35' in row(page) and page.locator('.toast').count() == 0, f'저장 뒤 값이 달라지거나 알림이 뜹니다: {row(page)!r} {page.locator(".toast").all_inner_texts()}')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 있습니다')


def save_failed(env, page, ctx):
    s, target = opened(env, page, ctx, '저장 실패 되돌림')
    held = hold(page)
    with page.expect_request('**/batch'):
        center(page, '0.30')
    caption(page, NEW_TEXT)
    check('0.30' in row(page), f'실패 전에 고친 중심값이 보이지 않습니다: {row(page)!r}')
    refuse(page, held)
    check('0.50' in row(page), f'실패한 중심값이 되돌려지지 않았습니다: {row(page)!r}')
    check(page.locator('.cue-row', has_text=NEW_TEXT).count() == 1, '실패와 무관한 뒤의 자막 편집이 사라졌습니다')
    check(stored(s, target) == (0.5, NEW_TEXT), f'서버 값이 다릅니다: {stored(s, target)}')
    check_toast_clear(page, ['.transport button'], '저장 실패')
    check(page.evaluate(NO_OVERFLOW_JS), f'{ctx["width"]}에서 가로 넘침이 있습니다')
    page.screenshot(path=str(ctx['out'] / f'shorts-reverted-{ctx["width"]}.png'))
    center(page, '0.40')
    saved(page)
    check(stored(s, target)[0] == 0.4, '실패 뒤 다시 고쳐 저장할 수 없습니다')


def undo_then_edit(env, page, ctx):
    s, target = opened(env, page, ctx, '되돌리기 직후 편집')
    center(page, '0.30')
    saved(page)
    undos, batches, refused = [], [], []
    page.route('**/history/undo', lambda route: undos.append(route))
    page.on('request', lambda request: batches.append(request) if request.url.endswith('/batch') else None)
    page.on('response', lambda response: refused.append(response.status) if response.status >= 400 else None)
    with page.expect_request('**/history/undo'):
        page.get_by_role('button', name='되돌리기', exact=True).click()
    radio(page, '배치', '정사각')
    page.wait_for_timeout(400)
    check('정사각' in row(page), f'되돌리기를 기다리는 동안 새 편집이 보이지 않습니다: {row(page)!r}')
    check(not batches, f'되돌리기 응답 전에 편집을 보냈습니다: {len(batches)}')
    undos[0].continue_()
    saved(page)
    page.wait_for_timeout(300)
    final = cut(s, target, 'c_seed1')
    check(final['motion']['pos'][0] == 0.5 and (final['layout'] or {}).get('preset') == 'square', f'두 결과가 모두 남지 않았습니다: {final["motion"]["pos"]} {final["layout"]}')
    check('0.50' in row(page) and '정사각' in row(page) and not refused, f'화면이 다르거나 거절됐습니다: {row(page)!r} {refused}')


def check_free(page, what):
    page.evaluate('() => scrollTo(0, 0)')
    size = page.viewport_size
    wide = size['width'] > 1024
    check_toast_clear(page, [CONTROLS] if wide else [], what)
    check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 가로 넘침이 있습니다')
    if not wide:
        return
    toast = page.locator('.toast').bounding_box()
    head = page.locator('.mon-top').bounding_box()
    pane = page.locator('.mon').bounding_box()
    check(toast['y'] >= 0 and toast['y'] + toast['height'] <= size['height'], f'{what} 알림이 창 밖입니다: {toast}')
    check(toast['y'] >= head['y'] + head['height'] - 0.5 and toast['x'] >= pane['x'] and toast['x'] + toast['width'] <= pane['x'] + pane['width'] + 0.5,
          f'{what} 알림이 미리보기 머리 아래 자리가 아닙니다: {toast} 머리 {head} 미리보기 {pane}')


def notices_clear(env, page, ctx):
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    s, target = opened(env, page, ctx, '알림 자리')
    wrong = []
    for mode in ('일반', '초안', '소스'):
        if mode == '초안':
            s.agent_draft(target)
            page.get_by_role('region', name='에이전트 초안').wait_for()
            page.locator('.cut-row').nth(1).click()
        if mode == '소스':
            radio(page, '왼쪽 보기', '라이브러리')
            page.locator('.drawer .file-tile .thumb').first.click()
            page.locator('.src-panel .scene-tile').first.wait_for()
        for kind, status, answer, words in (('실패', 500, {'error': 'probe'}, REVERTED), ('충돌', 409, {'conflict': []}, CONFLICT_WORDS)):
            page.route('**/batch', json_route(status, answer))
            if mode == '소스':
                page.locator('.src-panel .scene-tile .thumb').first.focus()
                page.keyboard.press('Enter')
            else:
                radio(page, '고칠 것', '배치')
                radio(page, '배치', '정사각')
            page.locator('.toast', has_text=words).wait_for()
            saved(page)
            page.unroute('**/batch')
            page.wait_for_timeout(200)
            page.evaluate('() => scrollTo(0, 0)')
            page.screenshot(path=str(ctx['out'] / f'toast-shorts-{mode}-{kind}-{ctx["width"]}.png'))
            try:
                check_free(page, f'{mode} {kind}')
            except AssertionError as error:
                wrong.append(str(error))
            page.get_by_role('button', name='알림 닫기').click()
    check(not wrong, ' / '.join(wrong))


def focus_14(env, page, ctx):
    s, target = opened(env, page, ctx, '저장 전 초점')
    held = hold(page)
    square = page.get_by_role('radiogroup', name='배치').get_by_role('radio', name='정사각')
    with page.expect_request('**/batch'):
        square.click()
    check(square.evaluate(FOCUSED_JS), f'14: 배치를 누른 뒤 초점이 그 칸에 없습니다: {page.evaluate(FOCUS_JS)}')
    field(page).fill('0.30')
    field(page).press('Enter')
    check(field(page).evaluate(FOCUSED_JS), f'14: 중심값 Enter 뒤 초점이 칸을 떠납니다: {page.evaluate(FOCUS_JS)}')
    caption(page, NEW_TEXT)
    box = page.get_by_role('textbox', name='자막 문구')
    check(box.evaluate(FOCUSED_JS), f'14: 자막 Enter 뒤 초점이 칸을 떠납니다: {page.evaluate(FOCUS_JS)}')
    page.get_by_role('button', name='자막 빼기').click()
    page.locator('.cue-row', has_text=NEW_TEXT).wait_for(state='detached')
    page.wait_for_function('() => document.activeElement?.matches(".cue-row")', timeout=2000)
    check(page.evaluate(SAVING_JS), '14: 저장을 붙잡지 못했습니다')
    release(held)
    saved(page)
    check(cue(s, target, 't_cap1') is None and stored_center(s, target) == 0.3, '14: 붙잡은 편집들이 차례로 저장되지 않았습니다')


def stored_center(s, target):
    return cut(s, target, 'c_seed1')['motion']['pos'][0]


def keys_15(env, page, ctx):
    s, target = opened(env, page, ctx, '저장 전 Tab과 Esc')
    held = hold(page)
    with page.expect_request('**/batch'):
        center(page, '0.30')
    field(page).fill('0.90')
    field(page).press('Escape')
    check(field(page).input_value() == '0.30', f'15: Esc가 보이던 미저장 값으로 되돌리지 않습니다: {field(page).input_value()}')
    field(page).focus()
    for control in (page.get_by_role('slider', name='중심 세로 조절'), field(page, '세로')):
        page.keyboard.press('Tab')
        check(control.evaluate(FOCUSED_JS), f'15: 저장 중 Tab 순서가 바뀝니다: {page.evaluate(FOCUS_JS)}')
    caption(page, NEW_TEXT)
    box = page.get_by_role('textbox', name='자막 문구')
    box.fill('버릴 글')
    box.press('Escape')
    check(box.input_value() == NEW_TEXT, f'15: Esc가 고치던 자막을 미저장 값으로 되돌리지 않습니다: {box.input_value()}')
    release(held)
    saved(page)
    check(stored(s, target) == (0.3, NEW_TEXT), f'15: Esc가 버린 값이 저장됐습니다: {stored(s, target)}')


def narrow_16(env, page, ctx):
    s, target = opened(env, page, ctx, LONG_TITLE)
    page.route('**/batch', json_route(500, {'error': 'probe'}))
    center(page, '0.30')
    page.locator('.toast', has_text=REVERTED).wait_for()
    saved(page)
    page.unroute('**/batch')
    check('0.50' in row(page), f'16: 실패한 중심값이 되돌려지지 않았습니다: {row(page)!r}')
    check(page.evaluate(NO_OVERFLOW_JS), '16: 되돌림 알림에서 가로 넘침이 있습니다')
    check_toast_clear(page, ['.transport button'], '16')


def resize_18(env, page, ctx):
    s, target = opened(env, page, ctx, '저장 중 창 크기')
    held = hold(page)
    with page.expect_request('**/batch'):
        center(page, '0.30')
    for width in (360, ctx['width']):
        page.set_viewport_size({'width': width, 'height': 1000})
        page.wait_for_timeout(300)
        check(page.evaluate(NO_OVERFLOW_JS), f'18: {width}에서 가로 넘침이 있습니다')
        check('0.30' in row(page) and field(page).input_value() == '0.30', f'18: {width}에서 미저장 값이 사라집니다: {row(page)!r} {field(page).input_value()}')
    refuse(page, held)
    for width in (360, ctx['width']):
        page.set_viewport_size({'width': width, 'height': 1000})
        page.wait_for_timeout(300)
        check(page.locator('.toast').count() == 1, f'18: {width}에서 알림이 {page.locator(".toast").count()}개입니다')
        check_free(page, f'18 {width}')


STATES = [
    ('shorts-optimistic-held', held_edits, [1440, 360], ()),
    ('shorts-optimistic-failed-17', save_failed, [1440, 360], FAILED),
    ('shorts-optimistic-undo', undo_then_edit, [1440, 360], ()),
    ('shorts-optimistic-notice-clear', notices_clear, [1440, 1100, 1025, 360], FAILED),
    ('shorts-optimistic-focus-14', focus_14, [1440], ()),
    ('shorts-optimistic-keys-15', keys_15, [1440], ()),
    ('shorts-optimistic-narrow-16', narrow_16, [360], FAILED),
    ('shorts-optimistic-resize-18', resize_18, [1440], (*FAILED, *TOAST)),
]
