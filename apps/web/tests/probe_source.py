from probe_support import boxes, check, check_still, check_toast_clear

TRANSPORT = '.src-left .transport'


def open_source(env, page, media):
    page.goto(f'{env.dev.url}/m/{media["id"]}')
    page.locator('.srow').first.wait_for()
    page.wait_for_function('() => { const v = document.querySelector(".proxy-stage video"); return v && v.readyState >= 2; }', timeout=10000)


def server_scenes(env, media):
    return env.dev.call('GET', f'/api/media/{media["id"]}/scenes')


def browse(env, page, ctx):
    lib = env.library()
    open_source(env, page, lib['ready'])
    check(page.locator('.srow').count() == 5, '씬 목록이 5개가 아닙니다')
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
    out = server_scenes(env, media)[0]['out_t']
    check(out['num'] * 25 == 51 * out['den'], f'경계가 1프레임 옮겨 저장되지 않았습니다: {out}')
    second = page.get_by_role('slider', name='씬 2, 3 경계')
    box = second.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + 20)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] / 2 + 30, box['y'] + 20, steps=4)
    page.mouse.up()
    page.wait_for_function(f'() => document.querySelectorAll("[role=slider]")[1].getAttribute("aria-valuenow") !== "95"')
    page.wait_for_timeout(300)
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


STATES = [
    ('source', browse, ()), ('source-boundary', boundary, ()), ('source-conflict', conflict, ('conflict', 'toast')), ('source-single', single, ()),
    ('source-detect', detect, ('conflict',)), ('source-loading', loading, ()),
]
