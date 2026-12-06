import time

from probe_media import FPS, SCENES
from probe_shorts_seed import Shorts
import probe_bin as bin_probe
from probe_bin import NAMES, NO_OVERFLOW_JS, pick_file, scene_tiles, tile, tiles, view_radio
from probe_support import check

SHORT_NOTICE = '칸보다 짧은 파일이에요'
SHORT_NAME = 'short_clip_01.mp4'
BAD_NAME = 'broken_take_99.mp4'
WHOLE_SECONDS = 12
VIDEO = '.src-mon video'
VIDEO_TIME_JS = f'() => document.querySelector("{VIDEO}").currentTime'
REWIND_JS = f'() => {{ const v = document.querySelector("{VIDEO}"); v.pause(); v.currentTime = 0; }}'
FOCUS_OUTSIDE_BODY_JS = '() => !!document.activeElement && document.activeElement !== document.body'
PREVIEW_ON_DROP_JS = '''() => window.addEventListener('drop', () => {
  const ghost = document.querySelector('.short-tl .clip-ghost');
  const clips = document.querySelectorAll('.short-tl .clip.v');
  window.__preview = { ghost: !!ghost, pushed: clips[1] ? clips[1].getBoundingClientRect().left : null };
}, true)'''
PRESSED_JS = '() => [...document.querySelectorAll(".src-panel .scene-tile .thumb")].findIndex((el) => el.getAttribute("aria-pressed") === "true")'


def extra(env):
    if not hasattr(env, 'file_insert_data'):
        origin = bin_probe.data(env)['origin']
        env.file_insert_data = {'short': env.seed.media(origin, SHORT_NAME, 'no-scenes', seconds=1), 'bad': env.seed.media(origin, BAD_NAME, 'failed')}
    return env.file_insert_data


def cuts(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['cuts']


def secs(t):
    return t['num'] / t['den']


def doc_fps(env, target):
    fps = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['sequence']['fps']
    return fps['num'] / fps['den']


def wait_cuts(env, target, count):
    deadline = time.time() + 8
    while time.time() < deadline:
        if len(cuts(env, target)) == count:
            return
        time.sleep(0.1)
    raise AssertionError(f'컷 수가 {count}이 되지 않았습니다: {len(cuts(env, target))}')


def newest(env, target, known):
    fresh = [c for c in cuts(env, target) if c['id'] not in known]
    check(len(fresh) == 1, f'새 컷이 하나여야 합니다: {len(fresh)}')
    return fresh[0]


def check_whole(cut, what, fps, seq_in=None):
    frames = WHOLE_SECONDS * fps
    check(cut['scene'] is None, f'{what}: 새 컷에 scene이 있습니다: {cut["scene"]}')
    check(secs(cut['src_in_t']) == 0, f'{what}: src_in_t가 0이 아닙니다: {cut["src_in_t"]}')
    check(abs(cut['seq_out'] - cut['seq_in'] - frames) <= 1, f'{what}: 컷 길이가 파일 길이 {frames:.1f}프레임이 아닙니다: {cut["seq_out"] - cut["seq_in"]}')
    if seq_in is not None:
        check(abs(cut['seq_in'] - seq_in) <= 1, f'{what}: 컷 시작이 {seq_in}이 아닙니다: {cut["seq_in"]}')


def free_project(env, ctx, name, ids):
    d = bin_probe.data(env)
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'trailer', bin_probe.CATEGORY)
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [m['id'] for m in d['media'][:3]] + list(ids)})
    Shorts(env).batch(target, [{'op': 'cut.add_from_scene', 'args': {'id': 'c_seed0', 'scene_id': d['scenes'][d['media'][0]['id']][0]['id']}}])
    return target


def grid_project(env, ctx, name, ids=()):
    return bin_probe.project(env, ctx, name, files=3, cuts=1, extra=list(ids))


def rewind(page):
    page.wait_for_function(f'() => document.querySelector("{VIDEO}") && document.querySelector("{VIDEO}").currentTime > 0.1')
    page.evaluate(REWIND_JS)
    page.wait_for_function(f'() => document.querySelector("{VIDEO}").currentTime === 0')


def pressed(page):
    return page.evaluate(PRESSED_JS)


def insert_free(env, page, ctx):
    x = extra(env)
    target = free_project(env, ctx, '파일 넣기 격자 없음', [x['bad']['id']])
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(3).wait_for()
    lane = page.locator('.tl-lane[data-track="V1"]')
    check(tile(page, BAD_NAME).locator('.thumb').get_attribute('draggable') != 'true', '실패한 파일 타일이 끌립니다')
    check(tile(page, NAMES[0]).locator('.thumb').get_attribute('draggable') == 'true', '정상 파일 타일이 끌리지 않습니다')
    pick_file(page, NAMES[0])
    check(scene_tiles(page).first.locator('.thumb').get_attribute('draggable') == 'true', '「전체」 타일이 끌리지 않습니다')
    scene_tiles(page).first.locator('.thumb').drag_to(lane)
    wait_cuts(env, target, 2)
    first = newest(env, target, {'c_seed0'})
    fps = doc_fps(env, target)
    check_whole(first, '「전체」 타일 끌기', fps, next(c for c in cuts(env, target) if c['id'] == 'c_seed0')['seq_out'])
    tile(page, NAMES[1]).locator('.thumb').drag_to(lane)
    wait_cuts(env, target, 3)
    second = newest(env, target, {'c_seed0', first['id']})
    check_whole(second, '파일 타일 끌기', fps, first['seq_out'])
    page.screenshot(path=str(ctx['out'] / 'file-insert-free.png'))
    short = bin_probe.project(env, ctx, '파일 넣기 숏츠', kind='ssy_shorts', cuts=2)
    bin_probe.open_shorts(env, page, short)
    tiles(page).nth(2).wait_for()
    boundary = max(c['seq_out'] for c in cuts(env, short) if c['id'] == 'c_seed0')
    ghost_lane = page.locator('.short-tl .lane:not(.ruler)').first
    box = ghost_lane.bounding_box()
    total = max(cuts(env, short)[-1]['seq_out'], FPS * 2 * 10)
    page.evaluate(PREVIEW_ON_DROP_JS)
    tile(page, NAMES[1]).locator('.thumb').drag_to(ghost_lane, target_position={'x': box['width'] * boundary / total, 'y': box['height'] / 2})
    preview = page.evaluate('() => window.__preview')
    check(preview and preview['ghost'] and preview['pushed'] >= box['x'] + box['width'] - 1, f'끄는 동안 뒤 컷이 파일 길이만큼 밀려 보이지 않습니다: {preview}')
    wait_cuts(env, short, 3)
    after = {c['id']: c for c in cuts(env, short)}
    fresh = newest(env, short, {'c_seed0', 'c_seed1'})
    shorts_fps = doc_fps(env, short)
    check_whole(fresh, '숏츠 두 컷 사이', shorts_fps, boundary)
    check(abs(after['c_seed1']['seq_in'] - (boundary + WHOLE_SECONDS * shorts_fps)) <= 1, f'뒤 컷이 파일 길이만큼 밀리지 않았습니다: {after["c_seed1"]["seq_in"]}')
    page.screenshot(path=str(ctx['out'] / 'file-insert-shorts.png'))


def insert_slot(env, page, ctx):
    x = extra(env)
    target = grid_project(env, ctx, '파일 넣기 칸', [x['short']['id']])
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(3).wait_for()
    tile(page, NAMES[1]).locator('.thumb').drag_to(page.locator('[data-slot="4-8"]'))
    wait_cuts(env, target, 2)
    placed = newest(env, target, {'c_seed0'})
    check(placed['slot'] == {'from_marker': 4, 'to_marker': 8}, f'놓은 칸이 다릅니다: {placed["slot"]}')
    check(placed['scene'] is None and secs(placed['src_in_t']) == 0, f'칸에 놓은 컷이 파일 처음부터가 아닙니다: {placed}')
    fps = doc_fps(env, target)
    check(abs(secs(placed['src_out_t']) - (placed['seq_out'] - placed['seq_in']) / fps) <= 1 / fps, f'컷 길이가 칸과 같지 않습니다: {placed}')
    pick_file(page, NAMES[1])
    page.get_by_role('button', name='넣기').click()
    wait_cuts(env, target, 3)
    put = newest(env, target, {'c_seed0', placed['id']})
    check(put['scene'] is None and put['slot'] == {'from_marker': 8, 'to_marker': 12} and secs(put['src_in_t']) == 0, f'「전체」 「넣기」가 다음 빈 칸의 전체가 아닙니다: {put}')
    tile(page, SHORT_NAME).locator('.thumb').drag_to(page.locator('[data-slot="12-16"]'))
    page.get_by_text(SHORT_NOTICE).wait_for()
    page.wait_for_timeout(400)
    check(len(cuts(env, target)) == 3, '칸보다 짧은 파일을 놓았는데 컷이 늘었습니다')
    page.screenshot(path=str(ctx['out'] / 'file-insert-slot-short.png'))


def keys(env, page, ctx):
    target = grid_project(env, ctx, '모니터 키')
    scenes = bin_probe.data(env)['scenes'][bin_probe.data(env)['media'][0]['id']]
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    check(scene_tiles(page).count() == 1 + len(SCENES), '소스 패널이 열리지 않았습니다')
    rewind(page)
    for _ in range(10):
        page.keyboard.press('ArrowRight')
    page.wait_for_timeout(200)
    now = page.evaluate(VIDEO_TIME_JS)
    check(abs(now - 10 / FPS) <= 1 / FPS + 1e-3, f'오른쪽 화살표 10번이 10프레임 앞이 아닙니다: {now}')
    page.keyboard.press('Shift+ArrowRight')
    page.wait_for_timeout(150)
    now = page.evaluate(VIDEO_TIME_JS)
    check(abs(now - 20 / FPS) <= 1 / FPS + 1e-3, f'Shift와 오른쪽 화살표가 10프레임 앞이 아닙니다: {now}')
    page.keyboard.press('Shift+ArrowLeft')
    page.wait_for_timeout(150)
    now = page.evaluate(VIDEO_TIME_JS)
    check(abs(now - 10 / FPS) <= 1 / FPS + 1e-3, f'Shift와 왼쪽 화살표가 10프레임 뒤가 아닙니다: {now}')
    check(page.evaluate(f'() => document.querySelector("{VIDEO}").paused'), '화살표로 움직인 뒤에도 재생 중입니다')
    check(pressed(page) == 0, '처음 고른 것이 「전체」가 아닙니다')
    page.keyboard.press('ArrowDown')
    check(pressed(page) == 1, f'아래 화살표가 다음 타일을 고르지 않았습니다: {pressed(page)}')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('ArrowUp')
    check(pressed(page) == 1, f'위 화살표가 앞 타일을 고르지 않았습니다: {pressed(page)}')
    page.keyboard.press('ArrowUp')
    page.keyboard.press('ArrowUp')
    check(pressed(page) == 0, '위 화살표가 「전체」에서 멈추지 않았습니다')
    for _ in range(len(SCENES) + 3):
        page.keyboard.press('ArrowDown')
    check(pressed(page) == len(SCENES), f'아래 화살표가 마지막 타일에서 멈추지 않았습니다: {pressed(page)}')
    for _ in range(len(SCENES) - 1):
        page.keyboard.press('ArrowUp')
    check(pressed(page) == 1, '위 화살표로 첫 씬 타일에 돌아오지 못했습니다')
    page.screenshot(path=str(ctx['out'] / 'source-keys-trailer.png'))
    page.keyboard.press('Enter')
    wait_cuts(env, target, 2)
    check(newest(env, target, {'c_seed0'})['scene'] == scenes[0]['id'], 'Enter가 고른 씬을 넣지 않았습니다')
    page.keyboard.press('Escape')
    check(view_radio(page, '타임라인').get_attribute('aria-checked') == 'true', 'Esc가 「타임라인」으로 돌아가지 않았습니다')
    view_radio(page, '소스').click()
    scene_tiles(page).first.locator('.thumb').click()
    page.wait_for_function(f'() => document.querySelector("{VIDEO}").currentTime > 0.05')
    page.evaluate(f'() => {{ const v = document.querySelector("{VIDEO}"); v.pause(); v.currentTime = {SCENES[2][0] / FPS + 0.2}; }}')
    scene_tiles(page).nth(3).locator('.thumb[aria-current="true"]').wait_for()
    check(scene_tiles(page).locator('.thumb[aria-current="true"]').count() == 1, '「전체」 재생 위치의 씬 타일 하나만 aria-current여야 합니다')
    page.get_by_role('searchbox', name='파일 찾기').click()
    before = (page.evaluate(VIDEO_TIME_JS), pressed(page), len(cuts(env, target)))
    for key in ['ArrowRight', 'ArrowRight', 'Shift+ArrowLeft', 'ArrowDown', 'ArrowUp', 'Enter']:
        page.keyboard.press(key)
    page.wait_for_timeout(400)
    after = (page.evaluate(VIDEO_TIME_JS), pressed(page), len(cuts(env, target)))
    check(before == after, f'찾기 칸에 초점이 있는데 화살표와 Enter가 모니터나 컷을 바꿨습니다: {before} -> {after}')
    check(view_radio(page, '소스').get_attribute('aria-checked') == 'true', '찾기 칸에서 키가 보기를 바꿨습니다')

    short = bin_probe.project(env, ctx, '모니터 키 숏츠', kind='ssy_shorts', cuts=2)
    bin_probe.open_shorts(env, page, short)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    rewind(page)
    page.keyboard.press('ArrowRight')
    page.wait_for_timeout(150)
    now = page.evaluate(VIDEO_TIME_JS)
    check(abs(now - 1 / FPS) <= 1 / FPS + 1e-3, f'숏츠에서 오른쪽 화살표가 1프레임 앞이 아닙니다: {now}')
    page.keyboard.press('Enter')
    wait_cuts(env, short, 3)
    page.screenshot(path=str(ctx['out'] / 'source-keys-shorts.png'))
    page.keyboard.press('Escape')
    check(view_radio(page, '타임라인').get_attribute('aria-checked') == 'true', '숏츠에서 Esc가 「타임라인」으로 돌아가지 않았습니다')


def focus_14(env, page, ctx):
    target = grid_project(env, ctx, '키 초점 14')
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    one = tile(page, NAMES[0]).locator('.thumb')
    one.click()
    page.locator('.src-panel').wait_for()
    page.keyboard.press('Enter')
    wait_cuts(env, target, 2)
    check(page.evaluate(FOCUS_OUTSIDE_BODY_JS) and one.evaluate('(el) => el === document.activeElement'), 'Enter로 넣은 뒤 초점이 파일 타일을 떠납니다')
    page.keyboard.press('Escape')
    check(page.evaluate(FOCUS_OUTSIDE_BODY_JS), 'Esc로 돌아온 뒤 초점이 사라집니다')
    view_radio(page, '소스').click()
    scene_tiles(page).first.locator('.thumb').click()
    put = page.get_by_role('button', name='넣기')
    put.click()
    wait_cuts(env, target, 3)
    check(put.evaluate('(el) => el === document.activeElement'), '「전체」를 넣은 뒤 초점이 「넣기」에 없습니다')


def tab_15(env, page, ctx):
    target = grid_project(env, ctx, '탭 15')
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    page.get_by_role('searchbox', name='파일 찾기').focus()
    seen = []
    for _ in range(30):
        page.keyboard.press('Tab')
        info = page.evaluate('() => { const el = document.activeElement; if (!el || el === document.body) return null; const r = el.getBoundingClientRect(); return { visible: r.width > 0 && r.height > 0 && el.getClientRects().length > 0, hidden: !!el.closest("[hidden]"), label: el.getAttribute("aria-label") || el.textContent.slice(0, 20) }; }')
        if info:
            seen.append(info)
    check(seen and all(i['visible'] and not i['hidden'] for i in seen), f'보이지 않거나 가려진 요소에 초점이 들어갑니다: {[i for i in seen if not i["visible"] or i["hidden"]]}')
    check(any('넣기' in i['label'] for i in seen), 'Tab으로 「넣기」에 닿지 않습니다')
    page.keyboard.press('Escape')
    check(view_radio(page, '타임라인').get_attribute('aria-checked') == 'true', '초점이 어디 있어도 Esc가 「타임라인」으로 돌아가야 합니다')


def narrow_16(env, page, ctx):
    x = extra(env)
    target = grid_project(env, ctx, '좁은 폭 16', [x['short']['id']])
    bin_probe.open_trailer(env, page, target, 360)
    tiles(page).nth(3).wait_for()
    pick_file(page, SHORT_NAME)
    page.get_by_role('button', name='넣기').click()
    page.get_by_text(SHORT_NOTICE).wait_for()
    check(len(cuts(env, target)) == 1, '칸보다 짧은 파일을 「넣기」했는데 컷이 늘었습니다')
    check(page.evaluate(NO_OVERFLOW_JS), '360에서 안내가 뜨자 가로 넘침이 생깁니다')
    inside = page.locator('.toast').evaluate('(el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }')
    check(inside, '360에서 안내가 화면 밖으로 나갑니다')
    page.screenshot(path=str(ctx['out'] / 'file-insert-narrow-360.png'))


def error_17(env, page, ctx):
    target = grid_project(env, ctx, '실패 17')
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    pattern = f'**/api/projects/{target["id"]}/batch'
    page.route(pattern, lambda route: route.fulfill(status=500, body='{}') if route.request.method == 'POST' else route.continue_())
    page.get_by_role('button', name='넣기').click()
    page.get_by_text('서버에 저장하지 못했어요').wait_for()
    page.wait_for_timeout(300)
    check(len(cuts(env, target)) == 1 and page.locator('.clip.cut').count() == 1, '저장이 실패했는데 컷이 늘어 보입니다')
    check(view_radio(page, '소스').get_attribute('aria-checked') == 'true', '저장이 실패하자 보기가 바뀝니다')
    page.screenshot(path=str(ctx['out'] / 'file-insert-failed.png'))
    page.unroute(pattern)


def resize_18(env, page, ctx):
    target = grid_project(env, ctx, '창 크기 18')
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    page.keyboard.press('ArrowDown')
    page.keyboard.press('ArrowDown')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(300)
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭으로 줄이자 가로 넘침이 생깁니다')
    check(pressed(page) == 2 and view_radio(page, '소스').get_attribute('aria-checked') == 'true', '폭을 바꾸자 고른 타일과 보기가 바뀝니다')
    page.keyboard.press('ArrowUp')
    check(pressed(page) == 1, '좁은 폭에서 위 화살표가 앞 타일을 고르지 않습니다')
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.wait_for_timeout(300)
    page.keyboard.press('ArrowDown')
    check(pressed(page) == 2 and view_radio(page, '소스').get_attribute('aria-checked') == 'true', '다시 넓히자 키가 듣지 않거나 상태가 바뀝니다')


ACTIVE_PRESSED_JS = '() => { const el = document.activeElement; return !!el && el.classList.contains("thumb") && el.getAttribute("aria-pressed") === "true" && !!el.closest(".src-grid"); }'
CURSOR_JS = '(el) => getComputedStyle(el).cursor'


def focus_follows_pick(env, page, ctx):
    target = grid_project(env, ctx, '초점 따라가기')
    scenes = bin_probe.data(env)['scenes'][bin_probe.data(env)['media'][0]['id']]
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    scene_tiles(page).first.locator('.thumb').click()
    page.keyboard.press('ArrowDown')
    page.keyboard.press('ArrowDown')
    check(pressed(page) == 2, f'아래 화살표 두 번이 셋째 타일을 고르지 않았습니다: {pressed(page)}')
    check(page.evaluate(ACTIVE_PRESSED_JS), '화살표로 고른 뒤 초점이 고른 타일에 없습니다')
    check(page.locator('.src-panel .scene-tile .thumb[aria-pressed="true"]').count() == 1, '고른 타일이 하나가 아닙니다')
    page.keyboard.press('Enter')
    wait_cuts(env, target, 2)
    first = newest(env, target, {'c_seed0'})
    check(first['scene'] == scenes[1]['id'], f'트레일러 Enter가 고른 씬을 넣지 않았습니다: {first["scene"]}')
    page.keyboard.press('ArrowUp')
    page.keyboard.press('ArrowUp')
    check(pressed(page) == 0 and page.evaluate(ACTIVE_PRESSED_JS), '위 화살표로 「전체」를 고른 뒤 초점이 따라오지 않습니다')
    page.keyboard.press('Enter')
    wait_cuts(env, target, 3)
    check(newest(env, target, {'c_seed0', first['id']})['scene'] is None, '트레일러 Enter가 고른 「전체」를 넣지 않았습니다')
    page.screenshot(path=str(ctx['out'] / 'source-focus-pick-trailer.png'))

    short = bin_probe.project(env, ctx, '초점 따라가기 숏츠', kind='ssy_shorts', cuts=2)
    bin_probe.open_shorts(env, page, short)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    scene_tiles(page).nth(2).locator('.thumb').click()
    page.keyboard.press('ArrowUp')
    check(pressed(page) == 1 and page.evaluate(ACTIVE_PRESSED_JS), '숏츠에서 위 화살표로 고른 뒤 초점이 고른 타일에 없습니다')
    page.keyboard.press('ArrowUp')
    check(pressed(page) == 0 and page.evaluate(ACTIVE_PRESSED_JS), '숏츠에서 「전체」를 고른 뒤 초점이 따라오지 않습니다')
    page.keyboard.press('Enter')
    wait_cuts(env, short, 3)
    check(newest(env, short, {'c_seed0', 'c_seed1'})['scene'] is None, '숏츠 Enter가 고른 「전체」를 넣지 않았습니다')
    page.screenshot(path=str(ctx['out'] / 'source-focus-pick-shorts.png'))


def drag_cursor(env, page, ctx):
    target = grid_project(env, ctx, '끌기 커서')
    bin_probe.open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    file_cursor = tile(page, NAMES[0]).locator('.thumb').evaluate(CURSOR_JS)
    pick_file(page, NAMES[0])
    whole_cursor = scene_tiles(page).first.locator('.thumb').evaluate(CURSOR_JS)
    scene_cursor = scene_tiles(page).nth(1).locator('.thumb').evaluate(CURSOR_JS)
    check(file_cursor == whole_cursor == scene_cursor, f'끌기 커서가 같지 않습니다: 파일 {file_cursor}, 「전체」 {whole_cursor}, 씬 {scene_cursor}')


STATES = [
    ('bin-insert-file-free', insert_free, [1440], ()),
    ('bin-insert-file-slot', insert_slot, [1440], ('toast',)),
    ('source-monitor-keys', keys, [1440], ()),
    ('file-insert-focus-14', focus_14, [1440], ()),
    ('file-insert-tab-15', tab_15, [1440], ()),
    ('file-insert-narrow-16', narrow_16, [360], ('toast',)),
    ('file-insert-error-17', error_17, [1440], ('failed', 'toast')),
    ('file-insert-resize-18', resize_18, [1440], ()),
    ('source-focus-follows-pick', focus_follows_pick, [1440], ()),
    ('source-drag-cursor', drag_cursor, [1440], ()),
]
