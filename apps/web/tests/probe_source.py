import json

from probe_cut_move import center, drag
from probe_optimistic import REVERTED, hold, release
from probe_support import boxes, check, check_still, check_toast_clear, json_route

TRANSPORT = '.src-left .transport'
FOCUSED = 'el => el === document.activeElement'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
AGENT_LABEL = '에이전트가 고친 라벨'
TO_TOP_JS = '() => window.scrollTo(0, 0)'
NOTICE_HEIGHTS = {360: 800, 834: 1112, 1024: 768, 1440: 1000}
NOTICE_JS = '''() => { const r = document.querySelector('.toast').getBoundingClientRect(); return {top: r.top, bottom: r.bottom, window: innerHeight, scroll: scrollY}; }'''
SPOT_JS = '''() => { const box = (s) => document.querySelector(s).getBoundingClientRect(); const a = box('.toast-anchor'), t = box('.toast'), head = box('.src-top');
  return {anchor: a.top, head: head.bottom, center: (t.left + t.right) / 2 - (head.left + head.right) / 2, top: t.top}; }'''
TOPS_JS = '''() => ['.src-top', '.src-body', '.bbar'].map(s => document.querySelector(s).getBoundingClientRect().top)'''
HIDE_ANCHOR_JS = '''(hidden) => { document.querySelector('.toast-anchor').style.display = hidden ? 'none' : ''; }'''
LONG_LABEL = '보스가 화면 끝까지 돌진한 뒤 방패를 내려놓고 천천히 뒤돌아보는 아주 긴 장면 라벨'


def open_source(env, page, media):
    page.goto(f'{env.dev.url}/m/{media["id"]}')
    page.locator('.srow').first.wait_for()
    page.wait_for_function('() => { const v = document.querySelector(".proxy-stage video"); return v && v.readyState >= 2; }', timeout=10000)
    page.evaluate('() => document.fonts.ready.then(() => true)')


def server_scenes(env, media):
    return env.dev.call('GET', f'/api/media/{media["id"]}/scenes')


def saved(page):
    page.wait_for_function('() => document.querySelector(".bsaving").classList.contains("idle")')


def handle_of(page, number):
    return page.get_by_role('slider', name=f'씬 {number}, {number + 1} 경계')


def frame_at(handle):
    return int(handle.get_attribute('aria-valuenow'))


def stored_end(env, media, number):
    out = server_scenes(env, media)[number - 1]['out_t']
    return out['num'] * 25 / out['den']


def opened(env, page, ctx, name):
    media, scenes = env.fresh_source(f'{name}_{ctx["width"]}')
    open_source(env, page, media)
    return media, scenes


def drag_boundary(page, number):
    handle = handle_of(page, number)
    handle.scroll_into_view_if_needed()
    before = frame_at(handle)
    drag(page, center(handle), 24)
    return handle, before


def agent_label(env, media, scene, label):
    version = env.dev.call('GET', f'/api/projects/{media["project_id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{media["project_id"]}/batch', {'base_version': version, 'batch_id': f'agent-{scene["id"]}', 'ops': [
        {'op': 'scene.label', 'target_id': scene['id'], 'expected_rev': scene['rev'], 'args': {'label': label}}]})


def relabel(page, number, label):
    row = page.locator('.slist .srow').nth(number - 1)
    pencil = row.get_by_role('button', name=f'씬 {number} 라벨 고치기')
    pencil.click()
    box = page.get_by_role('textbox', name='씬 라벨')
    box.fill(label)
    box.press('Enter')
    return row, pencil


def shows_label(row, label):
    return row.locator('.slabel').count() == 1 and row.locator('.slabel').inner_text() == label


def browse(env, page, ctx):
    lib = env.library()
    open_source(env, page, lib['ready'])
    check(page.locator('.srow').count() == 5, '씬 목록이 5개가 아닙니다')
    facts = page.locator('.src-facts').inner_text()
    check('1920×1080' in facts and '29.97 fps' in facts, f'원본 화면 소스 정보에 해상도와 fps가 없습니다: {facts}')
    page.locator('.src-title').click()
    page.keyboard.press('ArrowRight')
    page.locator(TRANSPORT).get_by_text('0:00.04').wait_for()
    page.keyboard.press('ArrowDown')
    page.locator(TRANSPORT).get_by_text('씬 2 보스 돌진').wait_for()
    check(abs(page.evaluate('() => document.querySelector(".proxy-stage video").currentTime') - 2.0) < 0.001, '씬 이동이 프록시 프레임 번호 시각(50×1/25)으로 가지 않습니다')


def boundary(env, page, ctx):
    media, before = env.fresh_source(f'bound_{ctx["width"]}')
    open_source(env, page, media)
    handle = page.get_by_role('slider', name='씬 1, 2 경계')
    handle.focus()
    page.keyboard.press('ArrowRight')
    page.wait_for_function('() => document.querySelector("[role=slider]").getAttribute("aria-valuenow") === "51"')
    saved(page)
    out = server_scenes(env, media)[0]['out_t']
    check(out['num'] * 25 == 51 * out['den'], f'경계가 1프레임 옮겨 저장되지 않았습니다: {out}')
    second = page.get_by_role('slider', name='씬 2, 3 경계')
    box = second.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + 20)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] / 2 + 30, box['y'] + 20, steps=4)
    page.mouse.up()
    page.wait_for_function(f'() => document.querySelectorAll("[role=slider]")[1].getAttribute("aria-valuenow") !== "95"')
    saved(page)
    check(server_scenes(env, media)[1]['rev'] > before[1]['rev'], '끌어서 옮긴 경계가 저장되지 않았습니다')
    page.locator('.srow .sthumb').nth(2).click()
    page.locator('.src-title').click()
    for _ in range(5):
        page.keyboard.press('ArrowRight')
    page.keyboard.press('s')
    page.wait_for_function('() => document.querySelectorAll(".srow").length === 6')
    check(len(server_scenes(env, media)) == 6, 'S로 나눈 씬이 저장되지 않았습니다')
    page.keyboard.press('m')
    page.wait_for_function('() => document.querySelectorAll(".srow").length === 5')
    check(len(server_scenes(env, media)) == 5, 'M으로 합친 씬이 저장되지 않았습니다')


def conflict(env, page, ctx):
    media, scenes = env.fresh_source(f'conflict_{ctx["width"]}')
    page.route('**/events', lambda route: route.fulfill(status=200, content_type='text/event-stream', body='retry: 600000\n\n'))
    open_source(env, page, media)
    first = scenes[0]
    version = env.dev.call('GET', f'/api/projects/{media["project_id"]}/doc')['version']
    env.google.call('POST', f'/api/projects/{media["project_id"]}/batch', {'base_version': version, 'batch_id': f'agent-{media["id"]}', 'ops': [
        {'op': 'scene.label', 'target_id': first['id'], 'expected_rev': first['rev'], 'args': {'label': '에이전트가 고친 라벨'}}]}, headers={'x-tempest-actor': 'agent:blossom'})
    page.get_by_role('slider', name='씬 1, 2 경계').focus()
    layout = boxes(page, ['.src-body'])
    page.keyboard.press('ArrowRight')
    page.get_by_text('다른 곳에서 먼저 고쳐서 새로 불러왔어요').wait_for()
    check_still(layout, boxes(page, ['.src-body']), '씬 경계 충돌')
    page.evaluate(TO_TOP_JS)
    check_toast_clear(page, ['.transport button'], '씬 경계 충돌')
    shown = page.locator('.srow').first.inner_text()
    check('에이전트가 고친 라벨' in shown, f'충돌 뒤 화면의 씬이 서버와 다릅니다: {shown}')
    server = server_scenes(env, media)
    check(server[0]['out_t'] == first['out_t'], '충돌한 경계가 서버에 저장되었습니다')
    labels = page.locator('.srow .grow').all_inner_texts()
    check(all((s['label'] or '라벨 없음') in text for s, text in zip(server, labels)), f'화면의 씬 목록이 서버와 다릅니다: {labels}')


def single(env, page, ctx):
    lib = env.library()
    open_source(env, page, lib['bare'])
    check(page.locator('.srow').count() == 1 and page.get_by_text('나뉜 씬이 없어요').count() == 0, '컷이 없는 원본이 통 씬 하나로 보이지 않습니다')


def detect(env, page, ctx):
    lib = env.library()
    open_source(env, page, lib['ready'])
    button = page.get_by_role('button', name='씬 다시 찾기')
    button.click()
    page.get_by_role('menuitem', name='장면 전환으로 다시 나누기').click()
    page.get_by_text('고친 씬 5개가 바뀌어요').wait_for()
    focused = page.evaluate('() => document.activeElement.textContent.trim()')
    check(focused == '취소', f'확인 줄이 열렸는데 초점이 「취소」에 없습니다: {focused}')
    page.keyboard.press('Escape')
    check(page.get_by_text('고친 씬 5개가 바뀌어요').count() == 0, 'Esc로 확인 줄이 닫히지 않습니다')
    check(button.evaluate('el => el === document.activeElement'), '확인 줄을 닫은 뒤 초점이 「씬 다시 찾기」로 돌아가지 않습니다')
    button.click()
    page.get_by_role('menuitem', name='장면 전환으로 다시 나누기').click()
    page.get_by_role('button', name='취소').click()
    check(button.count() == 1 and len(server_scenes(env, lib['ready'])) == 5, '취소했는데 씬이 바뀌었습니다')


def loading(env, page, ctx):
    lib = env.library()
    page.route(f'**/api/media/{lib["ready"]["id"]}', lambda route: None)
    page.goto(f'{env.dev.url}/m/{lib["ready"]["id"]}')
    page.locator('.src-frame .skeleton').first.wait_for()
    check(page.locator('.ptop').is_visible(), '불러오는 동안 머리가 먼저 서지 않습니다')


def held_drag(env, page, ctx):
    media, _ = opened(env, page, ctx, 'held')
    held = hold(page)
    with page.expect_request('**/batch'):
        handle, before = drag_boundary(page, 2)
    page.wait_for_timeout(600)
    shown = frame_at(handle)
    page.screenshot(path=str(ctx['out'] / f'source-held-{ctx["width"]}.png'))
    check(shown > before, f'저장 응답 전에 경계가 놓은 자리에 남지 않습니다: {before} -> {shown}')
    check(page.locator('.bsaving:not(.idle)').count() == 1 and stored_end(env, media, 2) == before, '요청을 붙잡았는데 저장 중이 아니거나 이미 저장됐습니다')
    release(held)
    saved(page)
    check(frame_at(handle) == shown and stored_end(env, media, 2) == shown, f'저장 뒤 경계가 다릅니다: 화면 {frame_at(handle)}, 서버 {stored_end(env, media, 2)}, 놓은 곳 {shown}')
    check(page.locator('.toast').count() == 0, f'정상 저장에 알림이 뜹니다: {page.locator(".toast").all_inner_texts()}')


def nudge_burst(env, page, ctx):
    media, _ = opened(env, page, ctx, 'burst')
    sent, refused = [], []
    page.on('request', lambda request: sent.append(request) if request.url.endswith('/batch') else None)
    page.on('response', lambda response: refused.append(response.status) if response.status >= 400 else None)
    handle = handle_of(page, 1)
    handle.focus()
    for _ in range(10):
        page.keyboard.press('ArrowRight')
    check(frame_at(handle) == 60, f'연타한 만큼 바로 보이지 않습니다: {frame_at(handle)}')
    saved(page)
    page.wait_for_timeout(500)
    check(1 <= len(sent) <= 2, f'화살표 10번이 묶음 {len(sent)}개로 갔습니다')
    check(not refused and page.locator('.toast').count() == 0, f'연타에 오류가 납니다: {refused}')
    check(stored_end(env, media, 1) == 60 and frame_at(handle) == 60, f'10프레임이 저장되지 않았습니다: {stored_end(env, media, 1)}')
    check(handle.evaluate(FOCUSED), '연타 뒤 초점이 경계에 없습니다')


def rollback(env, page, ctx):
    media, _ = opened(env, page, ctx, 'rollback')
    held = []
    page.route('**/batch', lambda route: held.append(route))
    with page.expect_request('**/batch'):
        handle, before = drag_boundary(page, 2)
    page.wait_for_timeout(300)
    check(frame_at(handle) > before, '실패하기 전에 놓은 자리가 보이지 않습니다')
    json_route(500, {'error': 'boom'})(held[0])
    page.get_by_text(REVERTED).wait_for()
    check(frame_at(handle) == before and stored_end(env, media, 2) == before, f'실패한 경계가 원래 자리로 돌아가지 않습니다: {frame_at(handle)} / {before}')
    page.screenshot(path=str(ctx['out'] / f'source-rollback-{ctx["width"]}.png'))
    page.evaluate(TO_TOP_JS)
    check_toast_clear(page, ['.transport button'], '경계 저장 실패')


def held_remote(env, page, ctx):
    media, scenes = env.fresh_source(f'remote_{ctx["width"]}')
    version = env.dev.call('GET', f'/api/projects/{media["project_id"]}/doc')['version']
    at = {'num': 200, 'den': 25}
    env.dev.call('POST', f'/api/projects/{media["project_id"]}/batch', {'base_version': version, 'batch_id': f'clip-{media["id"]}', 'ops': [
        {'op': 'scene.update', 'target_id': scenes[2]['id'], 'expected_rev': scenes[2]['rev'], 'args': {'out_t': at}},
        {'op': 'scene.update', 'target_id': scenes[3]['id'], 'expected_rev': scenes[3]['rev'], 'args': {'in_t': at}}]})
    env.seed.worker.plans[media['id']] = 'clipping'
    env.seed.worker.drain()
    open_source(env, page, media)
    held = hold(page)
    with page.expect_request('**/batch'):
        handle, before = drag_boundary(page, 1)
    shown = frame_at(handle)
    agent_label(env, media, server_scenes(env, media)[4], AGENT_LABEL)
    page.locator('.slist .srow').nth(4).get_by_text(AGENT_LABEL).wait_for()
    env.seed.worker.finish_clips(media['id'], env.dev)
    page.wait_for_function('() => decodeURIComponent(document.querySelectorAll(".srow .sthumb img")[2].src).includes("scene/")')
    page.screenshot(path=str(ctx['out'] / f'source-held-remote-{ctx["width"]}.png'))
    check(shown > before and frame_at(handle) == shown, f'다시 읽은 목록이 미저장 경계를 덮습니다: {shown} -> {frame_at(handle)}')
    release(held)
    saved(page)
    stored = server_scenes(env, media)
    check(stored_end(env, media, 1) == shown and stored[4]['label'] == AGENT_LABEL, f'풀었는데 둘 다 남지 않습니다: {stored_end(env, media, 1)} {stored[4]["label"]}')
    check(frame_at(handle) == shown and page.locator('.toast').count() == 0, '저장 뒤 화면이 다르거나 알림이 뜹니다')


def focus_14(env, page, ctx):
    opened(env, page, ctx, 'optfocus')
    held = hold(page)
    row, pencil = relabel(page, 2, '바로 보이는 라벨')
    page.wait_for_timeout(300)
    check(shows_label(row, '바로 보이는 라벨'), '저장 응답 전에 라벨이 보이지 않습니다')
    check(pencil.evaluate(FOCUSED), 'Enter 뒤 초점이 라벨 고치기 단추에 없습니다')
    first = page.locator('.slist .srow').first
    first.get_by_role('button', name='태그', exact=True).click()
    tags = page.get_by_role('textbox', name='태그, 쉼표로 나눔')
    check(tags.evaluate(FOCUSED), '태그 칸에 첫 초점이 없습니다')
    tags.fill('바로, 보이는 태그')
    tags.press('Enter')
    page.wait_for_timeout(300)
    check(first.locator('.chip .ell').all_inner_texts() == ['바로', '보이는 태그'], f'저장 응답 전에 태그가 보이지 않습니다: {first.inner_text()}')
    check(first.get_by_role('button', name='씬 1 라벨 고치기').evaluate(FOCUSED), '태그 Enter 뒤 초점이 사라집니다')
    release(held)
    saved(page)
    handle_of(page, 4).focus()
    page.keyboard.press('ArrowRight')
    page.keyboard.press('Delete')
    page.wait_for_function('() => document.querySelectorAll(".srow").length === 4')
    saved(page)
    check(page.evaluate('() => document.activeElement?.getAttribute("role")') == 'slider', '밀고 바로 지우자 초점이 사라집니다')


def tab_15(env, page, ctx):
    media, scenes = opened(env, page, ctx, 'opttab')
    held = hold(page)
    handle_of(page, 1).focus()
    page.keyboard.press('ArrowRight')
    page.keyboard.press('Tab')
    check(handle_of(page, 2).evaluate(FOCUSED), 'Tab이 다음 경계로 가지 않습니다')
    row = page.locator('.slist .srow').first
    pencil = row.get_by_role('button', name='씬 1 라벨 고치기')
    pencil.click()
    box = page.get_by_role('textbox', name='씬 라벨')
    box.fill('버릴 라벨')
    box.press('Escape')
    check(box.count() == 0 and pencil.evaluate(FOCUSED), 'Esc로 닫은 뒤 초점이 라벨 고치기 단추에 없습니다')
    check(frame_at(handle_of(page, 1)) == 51, 'Esc가 미저장 경계를 되돌립니다')
    release(held)
    saved(page)
    check(server_scenes(env, media)[0]['label'] == scenes[0]['label'] and stored_end(env, media, 1) == 51, 'Esc로 버린 라벨이 저장됐거나 경계가 저장되지 않았습니다')


def narrow_16(env, page, ctx):
    page.set_viewport_size({'width': 360, 'height': 900})
    opened(env, page, ctx, 'optnarrow')
    page.route('**/batch', json_route(500, {'error': 'boom'}))
    held = []
    page.route('**/batch', lambda route: held.append(route))
    with page.expect_request('**/batch'):
        row, _ = relabel(page, 1, LONG_LABEL)
    page.wait_for_timeout(300)
    check(shows_label(row, LONG_LABEL), '저장 전의 긴 라벨이 보이지 않습니다')
    check(page.evaluate(NO_OVERFLOW_JS), '긴 라벨에서 가로 스크롤이 생깁니다')
    check(row.locator('.slabel').evaluate('el => el.clientWidth > 0 && getComputedStyle(el).textOverflow === "ellipsis"'), '긴 라벨이 말줄임이 아닙니다')
    held[0].fallback()
    page.get_by_text(REVERTED).wait_for()
    check_toast_clear(page, ['.transport button'], '좁은 폭 저장 실패')
    check(page.evaluate(NO_OVERFLOW_JS), '실패 알림에서 가로 스크롤이 생깁니다')


def error_17(env, page, ctx):
    media, scenes = opened(env, page, ctx, 'opterror')
    page.route('**/batch', json_route(500, {'error': 'boom'}))
    row, _ = relabel(page, 1, '저장 실패할 라벨')
    page.get_by_text(REVERTED).wait_for()
    check(shows_label(row, scenes[0]['label']), f'실패한 라벨이 되돌아가지 않습니다: {row.inner_text()}')
    page.unroute('**/batch')
    row, _ = relabel(page, 1, '다시 넣은 라벨')
    saved(page)
    check(shows_label(row, '다시 넣은 라벨') and server_scenes(env, media)[0]['label'] == '다시 넣은 라벨', '다시 시도한 라벨이 저장되지 않습니다')


def resize_18(env, page, ctx):
    media, _ = opened(env, page, ctx, 'optresize')
    held = hold(page)
    with page.expect_request('**/batch'):
        handle, before = drag_boundary(page, 1)
    shown = frame_at(handle)
    page.locator('.slist .srow').nth(1).get_by_role('button', name='씬 2 라벨 고치기').click()
    box = page.get_by_role('textbox', name='씬 라벨')
    box.fill('쓰다 만 라벨')
    for width in (360, 1440, ctx['width']):
        page.set_viewport_size({'width': width, 'height': 900})
        check(page.evaluate(NO_OVERFLOW_JS), f'{width} 폭에서 가로 스크롤이 생깁니다')
        check(frame_at(handle) == shown and box.input_value() == '쓰다 만 라벨', f'{width} 폭에서 미저장 경계나 입력이 사라집니다')
    box.press('Escape')
    release(held)
    saved(page)
    check(shown > before and stored_end(env, media, 1) == shown, '크기를 바꾼 뒤 경계가 저장되지 않았습니다')


def failed_notice(page):
    page.get_by_text(REVERTED).wait_for()
    return page.evaluate(NOTICE_JS)


def notice_scrolled(env, page, ctx):
    page.set_viewport_size({'width': ctx['width'], 'height': NOTICE_HEIGHTS[ctx['width']]})
    opened(env, page, ctx, 'noticescroll')
    page.route('**/batch', json_route(500, {'error': 'boom'}))
    page.locator('.slist .srow').nth(4).scroll_into_view_if_needed()
    relabel(page, 5, '실패할 라벨')
    label = failed_notice(page)
    page.screenshot(path=str(ctx['out'] / f'source-notice-label-{ctx["width"]}.png'))
    page.get_by_role('button', name='알림 닫기').click()
    drag_boundary(page, 3)
    bound = failed_notice(page)
    page.screenshot(path=str(ctx['out'] / f'source-notice-bound-{ctx["width"]}.png'))
    hidden = {name: seen for name, seen in (('라벨', label), ('경계', bound)) if seen['top'] < 64 or seen['bottom'] > seen['window']}
    check(not hidden, f'아래로 내린 채 저장이 실패하면 알림이 화면에 없습니다: {hidden}')


def notice_top(env, page, ctx):
    page.set_viewport_size({'width': ctx['width'], 'height': NOTICE_HEIGHTS[ctx['width']]})
    opened(env, page, ctx, 'noticetop')
    tops = page.evaluate(TOPS_JS)
    page.evaluate(HIDE_ANCHOR_JS, True)
    bare = page.evaluate(TOPS_JS)
    page.evaluate(HIDE_ANCHOR_JS, False)
    check(all(abs(a - b) <= 1 for a, b in zip(tops, bare)), f'알림 자리가 화면 배치를 밀어냅니다: {tops} / {bare}')
    page.route('**/batch', json_route(500, {'error': 'boom'}))
    relabel(page, 1, '실패할 라벨')
    page.get_by_text(REVERTED).wait_for()
    page.evaluate(TO_TOP_JS)
    spot = page.evaluate(SPOT_JS)
    (ctx['out'] / f'source-notice-top-{ctx["width"]}.json').write_text(json.dumps({'tops': tops, 'notice': spot}))
    page.screenshot(path=str(ctx['out'] / f'source-notice-top-{ctx["width"]}.png'))
    check(abs(spot['anchor'] - spot['head']) <= 1 and abs(spot['center']) <= 1, f'스크롤 0에서 알림이 머리 줄 바로 아래 가운데가 아닙니다: {spot}')
    check_toast_clear(page, ['.src-top > :not(.toast-anchor)', '.transport button'], '원본 머리 줄')


NOTICE_STATES = [('source-notice-scrolled', notice_scrolled, [360, 834, 1024]), ('source-notice-top', notice_top, [360, 834, 1024, 1440])]
STATES = [
    ('source-held-drag', held_drag, ()), ('source-nudge-burst', nudge_burst, ()), ('source-rollback', rollback, ('failed', 'toast')),
    ('source-held-remote', held_remote, ()), ('source-optimistic-focus-14', focus_14, ()), ('source-optimistic-tab-15', tab_15, ()),
    ('source-optimistic-narrow-16', narrow_16, ('failed', 'toast')), ('source-optimistic-error-17', error_17, ('failed', 'toast')),
    ('source-optimistic-resize-18', resize_18, ()),
    ('source', browse, ()), ('source-boundary', boundary, ()), ('source-conflict', conflict, ('conflict', 'toast')), ('source-single', single, ()),
    ('source-detect', detect, ('conflict',)), ('source-loading', loading, ()),
]
