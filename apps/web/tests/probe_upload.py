import hashlib
import time

from probe_media import EMPTY_SIZE, LONG_PROBE
from probe_support import LONG_FILE, LONG_TITLE, MIB, check, check_chips, distinct, near, pixel

ROWS_JS = '''() => [...document.querySelectorAll('.up-row')].map(row => {
  const box = row.getBoundingClientRect();
  const kids = [...row.querySelectorAll('.fico, .up-name, .prog, .up-rate > *, .acts > *')].map(k => k.getBoundingClientRect()).filter(k => k.height > 0);
  const rate = row.querySelector('.up-rate');
  const stack = rate.querySelector('.stack');
  return {name: row.querySelector('.name').textContent, nameWidth: row.querySelector('.up-name').getBoundingClientRect().width,
    barRight: row.querySelector('.prog .bar').getBoundingClientRect().right, rateRight: rate.getBoundingClientRect().right,
    rateContent: rate.firstElementChild && rate.firstElementChild.getBoundingClientRect().right,
    rateOverflow: stack ? Math.max(stack.scrollWidth - rate.clientWidth, ...[...stack.children].map(c => c.scrollWidth - c.clientWidth)) : 0,
    padTop: Math.min(...kids.map(k => k.top)) - box.top, padBottom: box.bottom - Math.max(...kids.map(k => k.bottom))};
})'''


def check_rows(page, what):
    rows = page.evaluate(ROWS_JS)
    check(near([r['barRight'] for r in rows]), f'{what}: 행마다 진행 막대 끝이 다릅니다 {[r["barRight"] for r in rows]}')
    check(near([r['rateRight'] for r in rows]), f'{what}: 행마다 상태 칸 끝이 다릅니다 {[r["rateRight"] for r in rows]}')
    check(near([r['nameWidth'] for r in rows]), f'{what}: 행마다 파일 이름 칸 폭이 다릅니다 {[r["nameWidth"] for r in rows]}')
    if page.viewport_size['width'] < 720:
        content = [r['rateContent'] for r in rows if r['rateContent'] is not None]
        check(near(content + [rows[0]['rateRight']]), f'{what}: 좁은 폭에서 상태 글의 오른쪽 끝이 다릅니다 {content}')
    for row in rows:
        check(abs(row['padTop'] - row['padBottom']) <= 2, f'{what}: {row["name"]} 행의 위아래 여백이 {row["padTop"]}, {row["padBottom"]}입니다')
        check(row['rateOverflow'] <= 0, f'{what}: {row["name"]} 행의 속도 글이 상태 칸을 넘칩니다')
    return rows


def upload_page(server, page, kind='longform'):
    target = server.project(f'올리기 {time.time_ns()}', kind)
    page.goto(f'{server.url}/p/{target["id"]}')
    page.get_by_role('button', name='파일 고르기').wait_for()
    return target


def pick(page, *paths):
    page.locator('input[type=file]:not([webkitdirectory])').set_input_files([str(path) for path in paths])


def uploading(server, page, ctx):
    released = []

    def hold(route):
        if not released:
            released.append(1)
            route.continue_()

    page.route('**/blob/object?*', hold)
    upload_page(server, page)
    pick(page, server.write_file(LONG_FILE, 3 * MIB)[0], server.write_file('field_night_run_05.mp4', 2 * MIB)[0], server.write_file('arena_duel_take12.mov', MIB + 5)[0])
    page.locator('.up-row', has_text=LONG_FILE).get_by_text('조각 1 / 3').wait_for()
    check(page.locator('.up-row', has_text='arena_duel_take12.mov').get_by_text('차례 기다리는 중').count() == 1, '셋째 파일이 차례를 기다리지 않습니다')


def rows(server, page, ctx):
    upload_page(server, page)
    pick(page, server.write_file('done_take_01.mp4', MIB)[0])
    page.locator('.up-row', has_text='done_take_01.mp4').locator('.badge.ok').wait_for(timeout=20000)
    page.route('**/blob/object?*', lambda route: route.abort('failed'))
    pick(page, server.write_file('failed_take_02.mp4', MIB)[0])
    page.locator('.up-row', has_text='failed_take_02.mp4').get_by_role('button', name='다시 시도').wait_for(timeout=20000)
    page.unroute('**/blob/object?*')
    page.route('**/blob/object?*', lambda route: None)
    pick(page, server.write_file('active_take_03.mp4', 3 * MIB)[0], server.write_file('active_take_04.mp4', 2 * MIB)[0], server.write_file('queued_take_05.mov', MIB)[0])
    page.locator('.up-row', has_text='queued_take_05.mov').get_by_text('차례 기다리는 중').wait_for(timeout=20000)
    check_rows(page, '올리기 목록')


def speed(server, page, ctx):
    cdp = page.context.new_cdp_session(page)
    cdp.send('Network.enable')
    cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 20, 'downloadThroughput': -1, 'uploadThroughput': 400 * 1024})
    upload_page(server, page)
    pick(page, server.write_file('speed_take_a.mp4', 4 * MIB)[0], server.write_file('speed_take_b.mp4', 4 * MIB)[0], server.write_file('speed_take_c.mov', MIB)[0])
    total = page.locator('.up-total .bar')
    total.wait_for()
    before = total.bounding_box()['width']
    page.locator('.up-rate .stack').first.wait_for(timeout=20000)
    page.wait_for_timeout(300)
    after = total.bounding_box()['width']
    check(abs(before - after) <= 1, f'속도가 뜨자 전체 막대 폭이 {before}에서 {after}로 바뀝니다')
    check_rows(page, '속도가 보이는 목록')


def failed(server, page, ctx):
    page.route('**/blob/object?*', lambda route: route.abort('failed'))
    target = upload_page(server, page)
    pick(page, server.write_file('skill_fx_0412.mp4', MIB)[0])
    row = page.locator('.up-row', has_text='skill_fx_0412.mp4')
    row.get_by_role('button', name='다시 시도').wait_for(timeout=20000)
    page.unroute('**/blob/object?*')
    row.get_by_role('button', name='다시 시도').click()
    row.locator('.badge.ok').wait_for(timeout=20000)
    check(any(m['status'] not in ('uploading', 'trashed') for m in server.call('GET', f'/api/media?project_id={target["id"]}')), '다시 시도 뒤 올림이 끝나지 않았습니다')
    page.route('**/blob/object?*', lambda route: route.abort('failed'))
    pick(page, server.write_file('town_walk_A_01.mp4', MIB)[0])
    page.locator('.up-row', has_text='town_walk_A_01.mp4').get_by_role('button', name='다시 시도').wait_for(timeout=20000)


def mismatch(server, page, ctx):
    page.route('**/api/media/upload_complete', lambda route: route.fulfill(status=409, content_type='application/json', body='{"error": "Checksum or size mismatch"}'))
    upload_page(server, page)
    pick(page, server.write_file('cutscene_gate_02.mov', MIB)[0])
    page.locator('.up-row', has_text='cutscene_gate_02.mov').get_by_text('올리는 동안 파일이 바뀌었어요').wait_for(timeout=20000)


def resume(server, page, ctx):
    target = server.project(f'이어 올리기 {time.time_ns()}', 'shorts')
    resumed, data = server.write_file('boss_rush_take03.mp4', 3 * MIB)
    stalled, _ = server.write_file('dragon_flyby_v2.mp4', 2 * MIB)
    allowed, held = [], []

    def first_two(route):
        if len(allowed) < 2:
            allowed.append(route.request.url)
            route.continue_()
        else:
            held.append(route)

    tab = page.context.new_page()
    tab.route('**/blob/object?*', first_two)
    tab.goto(f'{server.url}/p/{target["id"]}')
    pick(tab, resumed)
    tab.locator('.up-row', has_text='boss_rush_take03.mp4').get_by_text('조각 2 / 3').wait_for()
    pick(tab, stalled)
    tab.locator('.up-row', has_text='dragon_flyby_v2.mp4').get_by_text('조각 0 / 2').wait_for()
    for route in held:
        route.abort('connectionclosed')
    tab.close()

    puts = []
    page.on('request', lambda request: puts.append(request.url) if request.method == 'PUT' and '/blob/object' in request.url else None)
    page.goto(f'{server.url}/p/{target["id"]}')
    page.get_by_text('멈춘 파일 2개').wait_for()
    pick(page, resumed)
    row = page.locator('.up-row', has_text='boss_rush_take03.mp4')
    row.locator('.badge.ok').wait_for(timeout=20000)
    check(len(puts) == 1, f'이어 올리기에서 PUT이 {len(puts)}번 일어났습니다')
    media = [m for m in server.call('GET', f'/api/media?project_id={target["id"]}') if m['name'] == 'boss_rush_take03.mp4' and m['status'] not in ('uploading', 'trashed')]
    check(len(media) == 1, '이어 올린 파일이 서버에 하나로 남지 않았습니다')
    check(media[0]['sha256'] == hashlib.sha256(data).hexdigest(), 'sha256이 원본과 다릅니다')
    page.get_by_text('멈춘 파일 1개').wait_for()


def destination(server, page, ctx):
    category = f'올릴 곳 확인 {ctx["width"]}'
    targets = [server.project(title, kind, category) for title, kind in [('파이널 데모', 'longform'), ('12월 1일 홍보', 'longform'), ('서소영 숏츠 보스전', 'shorts50'), (LONG_TITLE, 'longform')]]
    page.goto(f'{server.url}/p/{targets[0]["id"]}')
    seg = page.get_by_role('navigation', name='프로젝트')
    seg.wait_for()
    check(seg.locator('a').count() == 4, '올릴 곳에 프로젝트 넷이 보이지 않습니다')
    check_chips(seg, '올릴 곳')
    crumbs = page.locator('.path .crumb').all_inner_texts()
    check('프로젝트' not in crumbs, f'머리 경로에 「프로젝트」가 남아 있습니다: {crumbs}')


def facts(env, page, ctx):
    name = f'파일 정보 {ctx["width"]} {time.time_ns() % 100000}'
    target = env.dev.project(name, 'longform', f'파일 정보 대분류 {name}')
    env.seed.media(target, 'boss_rush_take03.mp4')
    env.seed.media(target, LONG_FILE, probe=LONG_PROBE)
    env.seed.media(target, 'take_audio_rough.m4a', probe=EMPTY_SIZE)
    env.seed.media(target, 'still_frame_01.png', probe=EMPTY_SIZE)
    page.goto(f'{env.dev.url}/p/{target["id"]}')
    page.locator('.up-row').nth(3).wait_for()
    meta = lambda file: page.locator('.up-row', has_text=file).locator('.up-name .meta').inner_text()
    video = meta('boss_rush_take03.mp4')
    check('1920×1080' in video and '29.97 fps' in video, f'프로젝트 파일 칸에 원본 해상도와 fps가 없습니다: {video}')
    long = meta(LONG_FILE)
    check('3840×2160' in long and '59.94 fps' in long, f'긴 이름 파일 칸에 원본 해상도와 fps가 없습니다: {long}')
    for file in ('take_audio_rough.m4a', 'still_frame_01.png'):
        text = meta(file)
        check('×' not in text and 'fps' not in text, f'{file} 파일 칸에 해상도나 fps가 보입니다: {text}')


def loading(server, page, ctx):
    target = server.project(f'첫 틀 {time.time_ns()}')
    held = []
    page.route('**/api/me', lambda route: held.append(route))
    page.goto(f'{server.url}/p/{target["id"]}')
    page.locator('.ptop').wait_for()
    page.wait_for_timeout(300)
    check(page.locator('.pbody .pcol').count() == 1 and page.locator('.proj').count() == 0, '올리기 주소의 첫 틀이 목록 패널입니다')
    page.screenshot(path=str(ctx['out'] / f'upload-session-loading-{ctx["width"]}-{ctx["theme"]}.png'))
    page.route('**/api/media?*', lambda route: None)
    for route in held:
        route.continue_()
    line = page.locator('.up-list[aria-label="올린 파일"] .skeleton').first
    line.wait_for()
    box = line.bounding_box()
    panel = page.locator('.up-list').bounding_box()
    base = pixel(page, panel['x'] + panel['width'] - 4, box['y'] + box['height'] / 2)
    for x in (box['x'] + 2, box['x'] + box['width'] - 3):
        check(distinct(pixel(page, x, box['y'] + box['height'] / 2), base), '올린 파일 뼈대가 패널 바탕과 구별되지 않습니다')
