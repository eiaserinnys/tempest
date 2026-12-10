import json
import time

import re
from fractions import Fraction

from probe_media import LONG_PROBE
from probe_support import LONG_FILE, boxes, check, check_still, check_toast_clear

NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
FRAME = {'num': 1001, 'den': 60000}
LAYOUT = ['.ed-main > .drawer-slot', '.ed-main > .pv', '.ed-main > .insp', '.ed-tl']
KEEP_CLEAR = ['.stepper button', '.transport button', '.clip.cut']
CONFLICT_TEXT = '다른 곳에서 먼저 고쳐서 새로 불러왔어요'
EDGE_TEXT = '원본 끝을 넘어서 옮기지 않았어요'
SLOW_SERVER_JS = '''(() => {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await real(input, init);
    const wait = String(input).endsWith('/batch') ? 600 : String(input).endsWith('/doc') ? 300 : 0;
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    return response;
  };
})()'''
FIRST_TAB_JS = '''() => {
  const all = [...document.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])')].filter(el => !el.disabled && el.getClientRects().length);
  const first = all.findIndex(el => el.closest('.tl'));
  all[first - 1].focus();
}'''


def project(env, ctx, name, cuts=0, grid=True):
    lib = env.library()
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '라이브러리 시험')
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [lib['ready']['id']]})
    env.seed.timeline(target, lib['scenes'], cuts=cuts, grid=grid)
    return target


def doc(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']


def open_editor(env, page, target, base=None):
    page.goto(f'{base or env.dev.url}/p/{target["id"]}/edit')
    page.locator('.tl-canvas').wait_for()
    page.wait_for_function('() => document.querySelector(".drawer") && !document.querySelector(".drawer .skeleton")')


def select_cut(page, index=0):
    page.locator('.clip.cut .clip-body').nth(index).click()
    page.get_by_role('complementary', name='고른 컷').wait_for()


def empty(env, page, ctx):
    target = project(env, ctx, '빈 타임라인', grid=False)
    open_editor(env, page, target)
    check(page.get_by_text('박자 격자가 없어요').count() == 1, '박자 격자 없음 안내가 없습니다')
    check(page.get_by_text('씬을 여기에 끌어 놓으세요').count() == 1, '빈 타임라인 안내가 없습니다')
    check(page.get_by_role('button', name='재생').is_disabled(), '빈 타임라인에서 재생이 눌립니다')


def music(env, page, ctx):
    lib = env.library()
    target = env.dev.project(f'음악 고르기 {ctx["width"]} {time.time_ns() % 100000}', 'longform', '라이브러리 시험')
    env.seed.media(target, 'theme_b_rough_mix.wav', 'music', (env.seed.fixtures / 'theme.wav').read_bytes())
    open_editor(env, page, target)
    page.get_by_role('button', name='theme_b_rough_mix.wav').click()
    page.locator('.slot-empty').first.wait_for()
    settle(page)
    grid = doc(env, target)['markers']['beat_grid']
    check(grid and grid['bpm'] == 107, f'음악을 넣었는데 박자 격자가 서지 않았습니다: {grid}')
    check(page.locator('.bfield', has_text='107.0').count() == 1, '템포가 보이지 않습니다')


def drop(env, page, ctx):
    target = project(env, ctx, '끌어 넣기')
    open_editor(env, page, target)
    page.locator('.drawer .file-tile', has_text='boss_rush_take03').locator('.thumb').click()
    tile = page.locator('.src-panel .scene-tile', has_text='보스 돌진').locator('.thumb')
    if ctx['width'] >= 1024:
        tile.drag_to(page.locator('[data-slot="0-4"]'))
    else:
        tile.focus()
        page.keyboard.press('Enter')
    page.locator('.clip.cut').first.wait_for()
    settle(page)
    cuts = doc(env, target)['cuts']
    check(len(cuts) == 1 and cuts[0]['slot'] == {'from_marker': 0, 'to_marker': 4}, f'빈 칸에 넣은 컷이 칸에 붙지 않았습니다: {cuts}')
    check(cuts[0]['scene'] == env.library()['scenes'][1]['id'], '끌어 넣은 씬이 아닙니다')
    page.get_by_role('button', name='되돌리기').click()
    page.wait_for_function('() => document.querySelectorAll(".clip.cut").length === 0')
    check(doc(env, target)['cuts'] == [], '되돌리기가 서버 문서에서 컷을 빼지 않았습니다')
    page.get_by_role('button', name='다시 하기').click()
    page.locator('.clip.cut').first.wait_for()
    check(len(doc(env, target)['cuts']) == 1, '다시 하기가 컷을 되살리지 않았습니다')
    page.locator('.src-panel .scene-tile', has_text='검기 세 번').locator('.thumb').focus()
    page.keyboard.press('Enter')
    page.wait_for_function('() => document.querySelectorAll(".clip.cut").length === 2')
    page.keyboard.press('Control+z')
    page.wait_for_function('() => document.querySelectorAll(".clip.cut").length === 1')
    page.keyboard.press('Control+Shift+z')
    page.wait_for_function('() => document.querySelectorAll(".clip.cut").length === 2')


def slot_menu(env, page, ctx):
    target = project(env, ctx, '빈 칸 메뉴', cuts=1)
    open_editor(env, page, target)
    plus = page.get_by_role('button', name='비트 5–9 빈 칸')
    if ctx['width'] >= 1024:
        for height in (1000, 800):
            page.set_viewport_size({'width': ctx['width'], 'height': height})
            page.wait_for_timeout(100)
            plus.click()
            box = page.get_by_role('menu', name='빈 칸').bounding_box()
            frame = page.locator('.ed-tl').bounding_box()
            inside = box['x'] >= frame['x'] - 1 and box['y'] >= frame['y'] - 1 and box['x'] + box['width'] <= frame['x'] + frame['width'] + 1 and box['y'] + box['height'] <= frame['y'] + frame['height'] + 1
            check(inside, f'{ctx["width"]}x{height}에서 빈 칸 메뉴가 타임라인 틀 밖으로 나갑니다: 메뉴 {box}, 틀 {frame}')
            page.keyboard.press('Escape')
        page.set_viewport_size({'width': ctx['width'], 'height': 1000})
        page.wait_for_timeout(100)
    page.evaluate(FIRST_TAB_JS)
    page.keyboard.press('Tab')
    for stop in page.locator('.tl-heads .tl-head[tabindex="0"], .tl-heads .tl-add').all():
        check(stop.evaluate('el => el === document.activeElement'), '타임라인의 Tab이 트랙 머리와 소리 줄의 「+」를 먼저 지나지 않습니다')
        page.keyboard.press('Tab')
    if ctx['width'] > 1024:
        check(page.get_by_role('separator', name='편집 트랙 머리 크기').evaluate('el => el === document.activeElement'), '타임라인의 첫 Tab이 트랙 머리 경계에 닿지 않습니다')
        page.keyboard.press('Tab')
    first = page.evaluate('() => document.activeElement.closest("[data-cut]")?.dataset.cut ?? document.activeElement.getAttribute("aria-label")')
    check(first == doc(env, target)['cuts'][0]['id'], f'타임라인의 첫 Tab이 박자 1–5 컷에 닿지 않습니다: {first}')
    plus.click()
    menu = page.get_by_role('menu', name='빈 칸')
    check(menu.get_by_role('menuitem').first.evaluate('el => el === document.activeElement'), '빈 칸 메뉴의 첫 초점이 첫 항목이 아닙니다')
    page.keyboard.press('ArrowDown')
    check(menu.get_by_role('menuitem', name='슬레이트 넣기').evaluate('el => el === document.activeElement'), '아래 화살표가 다음 항목으로 가지 않습니다')
    page.keyboard.press('Escape')
    check(menu.count() == 0, 'Esc로 메뉴가 닫히지 않습니다')
    check(plus.evaluate('el => el === document.activeElement'), '메뉴를 닫은 뒤 초점이 빈 칸 단추로 돌아가지 않습니다')
    plus.click()
    menu.get_by_role('menuitem', name='슬레이트 넣기').click()
    inspector = page.get_by_role('complementary', name='고른 슬레이트')
    inspector.wait_for()
    field = inspector.get_by_role('textbox', name='슬레이트 글자 KO')
    field.fill('곧 만나요')
    field.press('Enter')
    page.wait_for_timeout(500)
    slates = doc(env, target)['slates']
    check(len(slates) == 1 and slates[0]['bg'] == 'black' and slates[0]['text'].get('KO') == '곧 만나요', f'슬레이트 초안이 저장되지 않았습니다: {slates}')
    check(slates[0]['slot'] == {'from_marker': 4, 'to_marker': 8}, '슬레이트가 고른 칸에 들어가지 않았습니다')


def slip(env, page, ctx):
    target = project(env, ctx, '슬립', cuts=2)
    open_editor(env, page, target)
    select_cut(page)
    initial = doc(env, target)['cuts'][0]
    step = page.locator('.insp dd.row .step-v')
    check(step.inner_text() == '0f', f'슬립 시작 값이 0f가 아닙니다: {step.inner_text()}')
    page.keyboard.press('Period')
    page.wait_for_function('() => document.querySelector(".insp dd.row .step-v").textContent === "+1f"')
    settle(page)
    before = doc(env, target)['cuts'][0]
    check(before['src_in_t']['num'] * 60000 == before['src_in_t']['den'] * 1001, f'1프레임 슬립이 저장되지 않았습니다: {before["src_in_t"]}')
    check((before['seq_in'], before['seq_out']) == (initial['seq_in'], initial['seq_out']), '슬립이 시퀀스 위치를 바꿨습니다')
    layout = boxes(page, LAYOUT)
    page.keyboard.press('Shift+Comma')
    page.get_by_text('원본 끝을 넘어서 옮기지 않았어요').wait_for()
    check_still(layout, boxes(page, LAYOUT), '슬립 거절')
    check_toast_clear(page, KEEP_CLEAR, '슬립 거절')
    after = doc(env, target)['cuts'][0]
    check(after['src_in_t'] == before['src_in_t'] and after['src_out_t'] == before['src_out_t'], '거절된 슬립이 원본 구간을 바꿨습니다')
    check(step.inner_text() == '+1f', '거절 뒤 화면의 슬립 값이 바뀌었습니다')


def edit_saved_cut(env, target, op, args):
    view = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')
    cut = view['doc']['cuts'][0]
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': view['version'], 'batch_id': f'{op}-{target["id"]}', 'ops': [
        {'op': op, 'target_id': cut['id'], 'expected_rev': cut['rev'], 'args': args}]})


def slip_saved(env, target, frames):
    edit_saved_cut(env, target, 'cut.slip', {'delta_t': {'num': frames * FRAME['num'], 'den': FRAME['den']}})


def shoot_and_remove_cut(env, page, ctx, target):
    page.screenshot(path=str(ctx['out'] / f'{ctx["name"]}-{ctx["width"]}-edge.png'))
    edit_saved_cut(env, target, 'cut.remove', {})
    page.wait_for_function('() => document.querySelectorAll(".clip.cut").length === 0', timeout=10000)


def tail_frames(env, target):
    probe = env.dev.call('GET', f'/api/media/{env.library()["ready"]["id"]}')['probe']
    seconds = (json.loads(probe) if isinstance(probe, str) else probe)['duration']
    out = doc(env, target)['cuts'][0]['src_out_t']
    return int((seconds - out['num'] / out['den'] + 1e-9) * FRAME['den'] / FRAME['num'])


def slow_editor(env, page, ctx, name, prepare=None):
    target = project(env, ctx, name, cuts=1)
    if prepare:
        prepare(target)
    if ctx['width'] >= 1024:
        page.set_viewport_size({'width': ctx['width'], 'height': 900})
    sent, conflicts = [], []
    page.on('request', lambda request: sent.append(request.post_data_json) if request.method == 'POST' and request.url.endswith('/batch') else None)
    page.on('response', lambda response: conflicts.append(response.url) if response.status == 409 else None)
    page.add_init_script(SLOW_SERVER_JS)
    open_editor(env, page, target)
    select_cut(page)
    return target, doc(env, target)['cuts'][0]['seq_in'], sent, conflicts


def settle(page):
    for _ in range(2):
        page.wait_for_timeout(500)
        page.wait_for_function('() => !document.querySelector(".saved").textContent.includes("저장 중")', timeout=10000)


def check_slipped(env, page, ctx, target, conflicts, frames, moved, what):
    settle(page)
    shown = page.get_by_text(CONFLICT_TEXT).count()
    if conflicts or shown:
        page.screenshot(path=str(ctx['out'] / f'{ctx["name"]}-{ctx["width"]}-conflict.png'))
    check(not conflicts and not shown, f'{what}: 혼자 고치는데 충돌했습니다(409 {len(conflicts)}건, 안내 {shown}건)')
    cut = doc(env, target)['cuts'][0]
    got = Fraction(cut['src_in_t']['num'], cut['src_in_t']['den']) / Fraction(FRAME['num'], FRAME['den'])
    check(got == frames, f'{what}: 서버 src_in_t가 {got}프레임입니다({frames}프레임이어야 합니다)')
    check(cut['seq_in'] == moved, f'{what}: 서버 seq_in이 {cut["seq_in"]}입니다({moved}이어야 합니다)')
    value = page.locator('.insp dd.row .step-v').inner_text()
    check(value == (f'+{frames}f' if frames > 0 else f'{frames}f'), f'{what}: 화면 슬립 값 {value}이 서버 {frames}프레임과 다릅니다')
    check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 가로 넘침이 있습니다')


def slip_burst(env, page, ctx):
    target, start, sent, conflicts = slow_editor(env, page, ctx, '슬립 연타')
    forward = page.get_by_role('button', name='1프레임 뒤로 슬립')
    for _ in range(4):
        forward.click()
    check_slipped(env, page, ctx, target, conflicts, 4, start, '슬립 단추 4회 연타')
    check(len(sent) < 4, f'연타한 슬립이 합쳐지지 않았습니다: 요청 {len(sent)}건')
    check(forward.evaluate('el => el === document.activeElement'), '연타 뒤 초점이 슬립 단추를 떠났습니다')


def slip_keys(env, page, ctx):
    target, start, sent, conflicts = slow_editor(env, page, ctx, '슬립 글쇠')
    for _ in range(3):
        page.keyboard.press('Period')
    for _ in range(4):
        page.keyboard.down('Period')
    page.keyboard.up('Period')
    for _ in range(2):
        page.keyboard.press('Comma')
    check_slipped(env, page, ctx, target, conflicts, 5, start, '. , 연타와 키 반복')
    check(len(sent) < 4, f'연타한 글쇠 슬립이 합쳐지지 않았습니다: 요청 {len(sent)}건')
    page.keyboard.press('Period')
    page.keyboard.press('Period')
    page.keyboard.press('Control+z')
    check_slipped(env, page, ctx, target, conflicts, 5, start, '슬립 직후 되돌리기')
    page.keyboard.press('Control+Shift+z')
    check_slipped(env, page, ctx, target, conflicts, 7, start, '되돌린 슬립 다시 하기')


def slip_nudge(env, page, ctx):
    target, start, sent, conflicts = slow_editor(env, page, ctx, '밀고 슬립')
    forward = page.get_by_role('button', name='1프레임 뒤로 슬립')
    page.keyboard.press('Control+ArrowRight')
    forward.click()
    check_slipped(env, page, ctx, target, conflicts, 1, start + 1, 'Ctrl+오른쪽 직후 슬립 단추')
    page.keyboard.press('Control+ArrowRight')
    page.keyboard.press('Period')
    check_slipped(env, page, ctx, target, conflicts, 2, start + 2, 'Ctrl+오른쪽 직후 . 글쇠')
    forward.click()
    page.keyboard.press('Control+ArrowRight')
    check_slipped(env, page, ctx, target, conflicts, 3, start + 3, '슬립 직후 Ctrl+오른쪽')
    page.keyboard.press('Control+ArrowRight')
    opacity = page.get_by_role('textbox', name='불투명도')
    opacity.fill('50')
    opacity.press('Enter')
    check_slipped(env, page, ctx, target, conflicts, 3, start + 4, 'Ctrl+오른쪽 직후 불투명도')
    check(doc(env, target)['cuts'][0]['opacity'] == 0.5, '밀기 직후 바꾼 불투명도가 저장되지 않았습니다')
    forward.click()
    opacity.fill('80')
    opacity.press('Enter')
    check_slipped(env, page, ctx, target, conflicts, 4, start + 4, '슬립 직후 불투명도')
    check(doc(env, target)['cuts'][0]['opacity'] == 0.8, '슬립 직후 바꾼 불투명도가 저장되지 않았습니다')
    forward.click()
    page.get_by_role('button', name='컷 빼기').click()
    page.wait_for_function('() => document.querySelectorAll(".clip.cut").length === 0', timeout=10000)
    settle(page)
    check(not conflicts and doc(env, target)['cuts'] == [], f'슬립 직후 빼기가 충돌했습니다(409 {len(conflicts)}건)')


def check_stopped_at_edge(env, page, ctx, target, conflicts, rejects, frames, start, what):
    check_slipped(env, page, ctx, target, conflicts, frames, start, what)
    shown = page.get_by_text(EDGE_TEXT).count()
    check(shown == 1, f'{what}: 끝 안내가 {shown}건입니다(1건이어야 합니다)')
    check(not rejects, f'{what}: 서버가 묶음을 거절했습니다(400 {len(rejects)}건)')
    check_toast_clear(page, KEEP_CLEAR, what)


def edge_editor(env, page, ctx, name, prepare):
    target, start, sent, conflicts = slow_editor(env, page, ctx, name, prepare)
    rejects = []
    page.on('response', lambda response: rejects.append(response.url) if response.status == 400 else None)
    return target, start, conflicts, rejects


def slip_head_burst(env, page, ctx):
    target, start, conflicts, rejects = edge_editor(env, page, ctx, '앞 끝 연타', lambda target: slip_saved(env, target, 3))
    back = page.get_by_role('button', name='1프레임 앞으로 슬립')
    for _ in range(5):
        back.click()
    check_stopped_at_edge(env, page, ctx, target, conflicts, rejects, 0, start, '+3f에서 -1f 5회 연타')
    check(back.evaluate('el => el === document.activeElement'), '연타 뒤 초점이 슬립 단추를 떠났습니다')
    shoot_and_remove_cut(env, page, ctx, target)


def slip_head_keys(env, page, ctx):
    target, start, conflicts, rejects = edge_editor(env, page, ctx, '앞 끝 글쇠', lambda target: slip_saved(env, target, 6))
    for _ in range(25):
        page.keyboard.down('Comma')
    page.keyboard.up('Comma')
    check_stopped_at_edge(env, page, ctx, target, conflicts, rejects, 0, start, '+6f에서 , 글쇠 25회 반복')
    shoot_and_remove_cut(env, page, ctx, target)


def slip_tail_burst(env, page, ctx):
    room = []

    def near_end(target):
        room.append(tail_frames(env, target))
        slip_saved(env, target, room[0] - 2)

    target, start, conflicts, rejects = edge_editor(env, page, ctx, '뒤 끝 연타', near_end)
    forward = page.get_by_role('button', name='1프레임 뒤로 슬립')
    for _ in range(5):
        forward.click()
    check_stopped_at_edge(env, page, ctx, target, conflicts, rejects, room[0], start, '뒤 끝 2프레임 전에서 +1f 5회 연타')
    check(tail_frames(env, target) == 0, f'원본 끝에 닿지 않았습니다: {tail_frames(env, target)}프레임 남음')
    shoot_and_remove_cut(env, page, ctx, target)


def conflict(env, page, ctx):
    target = project(env, ctx, '충돌', cuts=1)
    open_editor(env, page, target)
    select_cut(page)
    cut = doc(env, target)['cuts'][0]
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.google.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'agent-{target["id"]}', 'ops': [
        {'op': 'cut.slip', 'target_id': cut['id'], 'expected_rev': cut['rev'], 'args': {'delta_t': {'num': 3 * 1001, 'den': 60000}}}]}, headers={'x-tempest-actor': 'agent:blossom'})
    page.keyboard.press('Period')
    page.get_by_text('다른 곳에서 먼저 고쳐서 새로 불러왔어요').wait_for()
    page.wait_for_function('() => document.querySelector(".insp dd.row .step-v").textContent === "+3f"')
    server = doc(env, target)['cuts']
    check(len(server) == 1 and server[0]['src_in_t']['num'] * 60000 == 3 * 1001 * server[0]['src_in_t']['den'], f'충돌한 슬립이 서버에 들어갔습니다: {server}')


def agent(env, page, ctx):
    target = project(env, ctx, '에이전트 알림', cuts=1)
    page.context.set_extra_http_headers({'authorization': 'Bearer probe-agent'})
    open_editor(env, page, target, env.google.url)
    page.wait_for_timeout(500)
    layout = boxes(page, LAYOUT)
    version = env.google.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    lib = env.library()
    env.google.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'blossom-{target["id"]}', 'ops': [
        {'op': 'cut.add_from_scene', 'args': {'id': 'c_agent', 'scene_id': lib['scenes'][2]['id'], 'slot': {'from_marker': 8, 'to_marker': 12}}}]}, headers={'x-tempest-actor': 'agent:blossom'})
    page.get_by_text(re.compile(f'blossom 님이 컷 1개를 바꿨어요.*판 {version + 1}')).wait_for()
    check_still(layout, boxes(page, LAYOUT), '에이전트 변경')
    check_toast_clear(page, KEEP_CLEAR, '에이전트 변경')
    check(page.locator('.toast').get_by_role('button', name='되돌리기').is_visible(), '에이전트 알림에 되돌리기 단추가 보이지 않습니다')
    check(page.locator('.clip.cut').count() == 2, '에이전트가 넣은 컷이 화면에 없습니다')
    check(page.get_by_role('radiogroup', name='에이전트 쓰기').count() == 0, '디렉터가 아닌데 보류 스위치가 보입니다')


def hold(env, page, ctx):
    target = project(env, ctx, '보류', cuts=1)
    open_editor(env, page, target)
    switch = page.get_by_role('radiogroup', name='에이전트 쓰기')
    switch.get_by_role('radio', name='보류').click()
    page.get_by_text('에이전트 변경은 거절해요').wait_for()
    check(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['hold'] is True, '보류가 서버에 저장되지 않았습니다')
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    status = env.google.status('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'held-{target["id"]}', 'ops': [{'op': 'marker.set_beat_grid', 'args': {'bpm': 90}}]})
    check(status == 409, f'보류 중 에이전트 쓰기가 거절되지 않았습니다({status})')
    select_cut(page)
    page.keyboard.press('Period')
    page.wait_for_function('() => document.querySelector(".insp dd.row .step-v").textContent === "+1f"')


def play(env, page, ctx):
    target = project(env, ctx, '러프컷', cuts=3)
    open_editor(env, page, target)
    page.wait_for_function('() => [...document.querySelectorAll(".pv-video")].some(v => v.readyState >= 2)', timeout=10000)
    start = page.locator('.pv .tc').inner_text()
    page.get_by_role('button', name='재생').click()
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.item === "c_seed1"', timeout=8000)
    page.wait_for_timeout(600)
    switch = int(page.locator('.pv-stage').get_attribute('data-switch-ms') or '99999')
    check(switch < 2000, f'컷 전환에 {switch}ms가 걸렸습니다')
    check(page.evaluate('() => { const v = document.querySelector(".pv-video.on"); return v && !v.paused && v.currentTime > 2.0; }'), '다음 컷의 프록시가 재생되고 있지 않습니다')
    page.get_by_role('button', name='멈춤').click()
    check(page.locator('.pv .tc').inner_text() != start, '재생해도 시각이 흐르지 않습니다')


def loading(env, page, ctx):
    target = project(env, ctx, '불러오기', cuts=1)
    page.route('**/api/projects/*/doc', lambda route: None)
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.ed .skeleton').first.wait_for()
    check(page.locator('.ptop').is_visible(), '불러오는 동안 머리가 먼저 서지 않습니다')


def error(env, page, ctx):
    target = project(env, ctx, '오류', cuts=1)
    calls = []
    page.route('**/api/projects/*/doc', lambda route: (calls.append(1), route.fulfill(status=500, body='{}'))[1])
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    retry = page.get_by_role('button', name='다시 시도')
    retry.wait_for()
    before = len(calls)
    retry.click()
    page.wait_for_timeout(300)
    check(len(calls) > before and retry.count() == 1, '다시 시도가 문서를 다시 부르지 않습니다')


def facts(env, page, ctx):
    lib = env.library()
    name = f'파일 정보 {ctx["width"]} {time.time_ns() % 100000}'
    target = env.dev.project(name, 'longform', '라이브러리 시험')
    long = env.seed.media(target, LONG_FILE, probe=LONG_PROBE)
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [lib['ready']['id'], long['id']]})
    open_editor(env, page, target)
    long_tile = page.locator('.drawer .file-tile', has_text=LONG_FILE)
    long_tile.wait_for()
    long_meta = long_tile.locator('.meta').inner_text()
    check('3840×2160' in long_meta and '59.94 fps' in long_meta, f'파일 서랍 타일에 원본 해상도와 fps가 없습니다: {long_meta}')
    ready = page.locator('.drawer .file-tile').filter(has=page.locator('.tile-label', has_text=re.compile(r'^boss_rush_take03\.mp4$')))
    ready_meta = ready.locator('.meta').inner_text()
    check('1920×1080' in ready_meta and '29.97 fps' in ready_meta, f'파일 서랍 타일에 원본 해상도와 fps가 없습니다: {ready_meta}')
    long_tile.locator('.thumb').click()
    panel = page.get_by_role('complementary', name='소스')
    values = panel.locator('.src-facts .meta')
    values.wait_for()
    source = values.inner_text()
    check('3840×2160' in source and '59.94 fps' in source, f'편집기 소스 패널에 원본 해상도와 fps가 없습니다: {source}')
    check(values.evaluate('el => el.scrollWidth <= el.clientWidth'), f'소스 패널 값 줄이 말줄임됩니다: {source}')
    person = panel.locator('.src-facts .person').last
    name = person.locator('.ell')
    check(name.inner_text().strip() != '' and name.evaluate('el => el.scrollWidth <= el.clientWidth'), f'소스 패널 올린 사람 이름이 잘리거나 비었습니다: {person.inner_text()}')
    check(values.bounding_box()['y'] < person.bounding_box()['y'], '소스 패널 값 줄이 올린 사람 줄 아래에 있지 않습니다')
    check(page.evaluate(NO_OVERFLOW_JS), '파일 서랍에서 가로 넘침이 생깁니다')


def resize(env, page, ctx):
    target = project(env, ctx, '창 크기', cuts=2)
    open_editor(env, page, target)
    select_cut(page, 1)
    page.get_by_role('searchbox', name='파일 찾기').fill('보스')
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(200)
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭에서 가로 넘침이 생깁니다')
    check(page.get_by_role('searchbox', name='파일 찾기').input_value() == '보스', '폭을 바꾸자 찾기 글이 사라집니다')
    check(page.get_by_role('complementary', name='고른 컷').count() == 1, '폭을 바꾸자 고른 컷이 풀렸습니다')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(200)
    check(page.evaluate(NO_OVERFLOW_JS), '넓은 폭으로 돌아오자 가로 넘침이 생깁니다')


STATES = [
    ('editor-empty', empty, ()), ('editor-music', music, ()), ('editor-drop', drop, ()), ('editor-files-facts', facts, ()), ('editor-slot-menu', slot_menu, ('menu',)),
    ('editor-slip', slip, ('rejected', 'toast')), ('editor-slip-burst', slip_burst, ()), ('editor-slip-keys', slip_keys, ()), ('editor-slip-nudge', slip_nudge, ()),
    ('editor-slip-head-burst', slip_head_burst, ('toast',)), ('editor-slip-head-keys', slip_head_keys, ('toast',)), ('editor-slip-tail-burst', slip_tail_burst, ('toast',)),
    ('editor-conflict', conflict, ('conflict', 'toast')), ('editor-agent', agent, ('toast',)), ('editor-hold', hold, ()),
    ('editor-play', play, ()), ('editor-loading', loading, ()), ('editor-error', error, ('failed',)),
]
