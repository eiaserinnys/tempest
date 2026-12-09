import re
import time
from fractions import Fraction
from urllib.parse import unquote

from probe_cells import STACKED
from probe_drag import cut_of, hold, per_frame, release, shot, version, wait_for_cut
from probe_editor import doc, open_editor
from probe_support import check, json_route

FPS = Fraction(60000, 1001)
ZOOM = 2.5
LONG_FROM, LONG_TO = 10, 34
STRIPS_URL = '**/api/media/thumbs'
TILE_URL = re.compile(r'thumb%2F[^&]*%2F\d{6}\.jpg')
BAR_JS = '(id) => [...document.querySelectorAll(`[data-cut="${id}"] img:not([hidden])`)].map((n) => ({tile: n.dataset.tile ?? null, src: n.getAttribute("src"), loaded: n.complete && n.naturalWidth > 0}))'
STRIP_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '썸네일 띠를 못 받은 모습을 보이려고 일부러 만든 500 응답'},)
SCROLL_JS = '() => { const tl = document.querySelector(".tl"); return {left: tl.scrollLeft, view: tl.clientWidth - document.querySelector(".tl-canvas").offsetLeft, max: tl.scrollWidth - tl.clientWidth}; }'
COVER_JS = '''(id) => {
  const tl = document.querySelector(".tl"); const canvas = document.querySelector(".tl-canvas");
  const left = tl.getBoundingClientRect().left + canvas.offsetLeft; const right = tl.getBoundingClientRect().left + tl.clientWidth;
  const clip = document.querySelector(`[data-cut="${id}"]`); const box = clip.getBoundingClientRect();
  const from = Math.max(left, box.left + 2); const to = Math.min(right, box.right - 2);
  const tiles = [...clip.querySelectorAll("img[data-tile]")].map((n) => n.getBoundingClientRect()).sort((a, b) => a.left - b.left);
  let reach = from; for (const tile of tiles) if (tile.left <= reach + 1) reach = Math.max(reach, tile.right);
  return {tiles: tiles.length, gap: Math.max(0, to - reach), view: right - left, frame: tiles[0]?.width ?? 0};
}'''
LOADED_JS = '''() => [...document.querySelectorAll(".clip.cut img")].filter((image) => { const box = image.getBoundingClientRect();
  return image.loading !== "lazy" || (box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight); }).every((image) => image.complete && image.naturalWidth > 0)'''
TILED_JS = '() => document.querySelectorAll(\'[data-cut="c_long"] img[data-tile]\').length > 1'


def frames(seconds):
    return round(seconds * FPS)


def second(value):
    return {'num': round(value * 10), 'den': 10}


def batch(env, target, ops):
    base = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': base, 'batch_id': f'strip-{time.time_ns()}', 'ops': ops})


def stage(env, ctx, name):
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '타임라인 띠 시험')
    reel = env.seed.media(target, '북쪽 항구 추격전 원본 촬영 03.mp4', reel=60)
    sound = env.seed.media(target, '파도와 갈매기.wav', 'music', (env.seed.fixtures / 'theme.wav').read_bytes())

    def cut(cut_id, start, end, seq_in):
        return {'op': 'cut.add', 'args': {'id': cut_id, 'media': reel['id'], 'src_in_t': second(start), 'src_out_t': second(end), 'seq_in': frames(seq_in)}}

    batch(env, target, [
        cut('c_short', 5, 5.4, 0), cut('c_long', LONG_FROM, LONG_TO, 0.4),
        cut('c_move', 40, 42, 26), {'op': 'cut.move', 'target_id': 'c_move', 'args': {'track': 2, 'seq_in': frames(0.5)}},
        cut('c_far', 44, 54, 40), {'op': 'cut.move', 'target_id': 'c_far', 'args': {'track': 2}},
        {'op': 'cell.add', 'args': {'id': 'e_gap', 'track': 3, 'seq_in': frames(0.5), 'seq_out': frames(2)}},
        {'op': 'audio.set_track', 'args': {'track': 'sfx', 'kind': 'sfx'}},
        {'op': 'audio.add_clip', 'args': {'id': 'a_wave', 'track': 'sfx', 'media': sound['id'], 'seq_in': frames(0.5), 'seq_out': frames(2.5)}},
    ])
    return target


def open_zoomed(env, page, target, zoom=ZOOM):
    page.add_init_script(f'localStorage.setItem("tempest.timeline.zoom", "{zoom}")')
    open_editor(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    page.wait_for_function(LOADED_JS)


def scroll_of(page):
    return page.evaluate(SCROLL_JS)


def scroll_to(page, left):
    page.evaluate('(left) => new Promise((done) => { document.querySelector(".tl").scrollLeft = left; setTimeout(done, 250); })', left)


def point_on(locator):
    box = locator.bounding_box()
    return (box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)


def right_edge(page, y):
    box = page.locator('.tl').bounding_box()
    return (box['x'] + box['width'] - 12, y)


def outside_frame(page, ppf):
    before = scroll_of(page)
    check(before['left'] == 0 and before['max'] > before['view'] / 2, f'확대한 타임라인이 가로로 넘치지 않습니다: {before}')
    return before['view'] / ppf


def drag_to_right_edge(page, start, wait=2500):
    hold(page, start, right_edge(page, start[1]))
    page.wait_for_timeout(wait)


def check_stopped(page, what):
    first = scroll_of(page)['left']
    page.wait_for_timeout(400)
    check(scroll_of(page)['left'] == first, f'{what}: 끌기가 끝난 뒤에도 타임라인이 스크롤됩니다')


def ppf_of(page, env, target):
    return per_frame(page, cut_of(env, target, 'c_move'))


def move_scroll(env, page, ctx):
    target = stage(env, ctx, '컷 끌기 자동 스크롤')
    open_zoomed(env, page, target)
    ppf = ppf_of(page, env, target)
    edge = outside_frame(page, ppf)
    start = point_on(page.locator('[data-cut="c_move"] .clip-body'))
    start_max = scroll_of(page)['max']
    drag_to_right_edge(page, start)
    shot(page, ctx, 'mid')
    check(0 < scroll_of(page)['left'] <= start_max + 1, f'오른쪽 가장자리에서 시작 때의 스크롤 폭 안에서 스크롤되지 않습니다: {scroll_of(page)}, 상한 {start_max}')
    release(page)
    moved = wait_for_cut(env, page, target, 'c_move', lambda c: c['seq_in'] > edge, '화면 밖으로 컷 끌기')
    check(moved['track'] == 2 and moved['seq_in'] > edge, f'저장된 컷이 끌기 전 화면 밖이 아닙니다: {moved["seq_in"]} <= {edge}')
    check_stopped(page, '컷 끌기')


def trim_scroll(env, page, ctx):
    target = stage(env, ctx, '다듬기 자동 스크롤')
    open_zoomed(env, page, target)
    ppf = ppf_of(page, env, target)
    edge = outside_frame(page, ppf)
    page.locator('[data-cut="c_move"] .clip-body').click()
    drag_to_right_edge(page, point_on(page.locator('[data-cut="c_move"] .edge.out')))
    release(page)
    wait_for_cut(env, page, target, 'c_move', lambda c: c['seq_out'] > edge, '화면 밖까지 컷 다듬기')
    check_stopped(page, '컷 다듬기')
    scroll_to(page, 0)
    page.locator('[data-cell="e_gap"] .cell-body').click(position={'x': 8, 'y': 8})
    drag_to_right_edge(page, point_on(page.locator('[data-cell="e_gap"] .edge.out')))
    release(page)
    for _ in range(40):
        cell = next(c for c in doc(env, target)['cells'] if c['id'] == 'e_gap')
        if cell['seq_out'] > edge:
            break
        page.wait_for_timeout(150)
    check(cell['seq_out'] > edge, f'셀 크기가 화면 밖까지 늘지 않았습니다: {cell}, {edge}')
    check_stopped(page, '셀 크기 바꾸기')


def audio_scroll(env, page, ctx):
    target = stage(env, ctx, '소리 밀기 자동 스크롤')
    open_zoomed(env, page, target)
    ppf = ppf_of(page, env, target)
    edge = outside_frame(page, ppf)
    drag_to_right_edge(page, point_on(page.locator('[data-clip="a_wave"]')))
    check(scroll_of(page)['left'] > 0, '소리 클립을 끌 때 타임라인이 스크롤되지 않습니다')
    release(page)
    for _ in range(40):
        clip = next(c for c in doc(env, target)['audio']['clips'] if c['id'] == 'a_wave')
        if clip['seq_in'] > edge:
            break
        page.wait_for_timeout(150)
    check(clip['seq_in'] > edge, f'저장된 소리 클립이 끌기 전 화면 밖이 아닙니다: {clip["seq_in"]} <= {edge}')
    check_stopped(page, '소리 밀기')


def tile_seconds(page):
    sources = page.locator('[data-cut="c_long"] img[data-tile]').evaluate_all('images => images.sort((a, b) => a.offsetLeft - b.offsetLeft).map((n) => n.getAttribute("src"))')
    return [int(re.search(r'(\d{6})\.jpg', unquote(source)).group(1)) for source in sources]


def tiles(env, page, ctx):
    target = stage(env, ctx, '긴 컷 썸네일 여러 칸')
    open_zoomed(env, page, target)
    page.wait_for_timeout(600)
    shot(page, ctx, 'zoomed')
    page.wait_for_function(TILED_JS, timeout=5000)
    page.wait_for_function(LOADED_JS)
    first = tile_seconds(page)[0]
    check(LONG_FROM <= first <= LONG_FROM + 3, f'첫 칸이 컷 시작 쪽 1초 장이 아닙니다: {first}')
    cover = page.evaluate(COVER_JS, 'c_long')
    check(cover['gap'] <= 1, f'보이는 긴 컷에 빈 칸이 있습니다: {cover}')
    short = page.locator('[data-cut="c_short"] img')
    check(short.count() == 1 and short.get_attribute('data-tile') is None, f'한 칸 컷이 지금의 한 장이 아닙니다: {short.count()}')
    box = page.locator('[data-cut="c_long"]').evaluate('el => el.offsetLeft + el.offsetWidth')
    scroll_to(page, box - scroll_of(page)['view'])
    page.wait_for_function(LOADED_JS)
    last = tile_seconds(page)[-1]
    check(last == LONG_TO - 1, f'마지막 칸이 컷 마지막 프레임 쪽 1초 장이 아닙니다: {last}')
    shot(page, ctx, 'end')
    page.locator('[data-cut="c_long"] .clip-body').click(position={'x': 5, 'y': 5})
    check(page.locator('[data-cut="c_long"]').get_attribute('class').split().count('on') == 1, '썸네일 칸 위를 눌러 컷이 골라지지 않습니다')


def tiles_max_zoom(env, page, ctx):
    target = stage(env, ctx, '최대 확대 썸네일 칸 수')
    open_zoomed(env, page, target, 16)
    page.wait_for_function(TILED_JS, timeout=5000)
    scroll_to(page, scroll_of(page)['max'] * 0.2)
    page.wait_for_function(LOADED_JS)
    cover = page.evaluate(COVER_JS, 'c_long')
    most = (cover['view'] * 3 + 256) / cover['frame'] + 2
    check(cover['gap'] <= 1 and cover['tiles'] <= most, f'최대 확대에서 칸이 비었거나 화면 수준보다 많이 만듭니다: {cover}, 상한 {most}')
    shot(page, ctx, 'max')


def focus_14(env, page, ctx):
    target = stage(env, ctx, '끌어 놓은 뒤 초점')
    open_zoomed(env, page, target)
    before = cut_of(env, target, 'c_move')
    drag_to_right_edge(page, point_on(page.locator('[data-cut="c_move"] .clip-body')), 1200)
    release(page)
    wait_for_cut(env, page, target, 'c_move', lambda c: c['seq_in'] != before['seq_in'], '끌어 놓기')
    page.wait_for_timeout(300)
    held = page.evaluate('() => document.activeElement.closest("[data-cut]")?.dataset.cut ?? document.activeElement.tagName')
    check(held == 'c_move', f'자동 스크롤로 끌어 놓은 뒤 초점이 끈 컷에 없습니다: {held}')


def escape_15(env, page, ctx):
    target = stage(env, ctx, '끌다가 Esc')
    open_zoomed(env, page, target)
    base = version(env, target)
    drag_to_right_edge(page, point_on(page.locator('[data-cut="c_move"] .clip-body')), 600)
    check(scroll_of(page)['left'] > 0, '끄는 동안 스크롤되지 않습니다')
    page.keyboard.press('Escape')
    check_stopped(page, 'Esc')
    check(page.locator('.clip-ghost').count() == 0, 'Esc 뒤에도 놓일 자리 표시가 남아 있습니다')
    release(page)
    page.wait_for_timeout(500)
    check(version(env, target) == base, 'Esc로 취소한 끌기가 저장됐습니다')
    still = stage(env, ctx, '가장자리에서 누르기만')
    open_zoomed(env, page, still)
    start = point_on(page.locator('[data-cut="c_long"] .clip-body'))
    page.mouse.move(*right_edge(page, start[1]))
    page.mouse.down()
    page.wait_for_timeout(600)
    check(scroll_of(page)['left'] == 0, '끌지 않고 누르기만 했는데 타임라인이 스크롤됩니다')
    page.mouse.up()


def narrow_16(env, page, ctx):
    target = stage(env, ctx, '좁은 폭 띠와 왼쪽 자동 스크롤')
    open_zoomed(env, page, target)
    page.wait_for_function(TILED_JS, timeout=5000)
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 페이지가 가로로 넘칩니다')
    before = cut_of(env, target, 'c_far')
    scroll_to(page, page.locator('[data-cut="c_far"]').evaluate('el => el.offsetLeft - 40'))
    started = scroll_of(page)['left']
    far = page.locator('[data-cut="c_far"]').bounding_box()
    start = (far['x'] + 120, far['y'] + far['height'] / 2)
    heads = page.locator('.tl-heads').bounding_box()
    hold(page, start, (heads['x'] + heads['width'] + 10, start[1]))
    page.wait_for_timeout(1500)
    check(scroll_of(page)['left'] < started, f'왼쪽 가장자리에서 타임라인이 되돌아가지 않습니다: {started} -> {scroll_of(page)["left"]}')
    release(page)
    wait_for_cut(env, page, target, 'c_far', lambda c: c['seq_in'] < before['seq_in'] - (start[0] - heads['x'] - heads['width']) / per_frame(page, c), '왼쪽 화면 밖으로 컷 끌기')
    shot(page, ctx, 'left')


def error_17(env, page, ctx):
    target = stage(env, ctx, '띠를 못 받은 타임라인')
    held = []
    page.route(STRIPS_URL, lambda route: held.append(route))
    open_zoomed(env, page, target)
    long = page.locator('[data-cut="c_long"] img')
    check(held and long.count() == 1 and long.get_attribute('data-tile') is None, f'띠를 기다리는 동안 지금의 한 장이 아닙니다: {long.count()}')
    shot(page, ctx, 'waiting')
    for route in held:
        json_route(500, {})(route)
    page.wait_for_timeout(600)
    check(long.count() == 1 and page.evaluate(LOADED_JS), '띠를 못 받은 뒤 한 장 그림이 사라지거나 깨졌습니다')
    shot(page, ctx, 'failed')
    page.unroute(STRIPS_URL)
    open_editor(env, page, target)
    page.wait_for_function(TILED_JS, timeout=5000)


def resize_18(env, page, ctx):
    target = stage(env, ctx, '창 크기 바꾼 띠')
    open_zoomed(env, page, target)
    page.wait_for_function(TILED_JS, timeout=5000)
    scroll_to(page, 900)
    for width in [390, 1440]:
        page.set_viewport_size({'width': width, 'height': 900})
        page.wait_for_timeout(600)
        cover = page.evaluate(COVER_JS, 'c_long')
        check(cover['gap'] <= 1 and cover['tiles'] > 1, f'{width}폭으로 바꾼 뒤 긴 컷에 빈 칸이 있습니다: {cover}')
        check(abs(scroll_of(page)['left'] - 900) <= 1, f'{width}폭으로 바꾸자 스크롤 위치가 바뀌었습니다: {scroll_of(page)}')


def hold_tiles(page):
    held = []
    page.route(TILE_URL, lambda route: held.append(route))
    return held


def wait_held(page, held):
    for _ in range(80):
        if held:
            break
        page.wait_for_timeout(100)
    check(held, '칸 그림 요청이 나가지 않았습니다')
    page.wait_for_timeout(400)


def release_tiles(page, held):
    for route in held:
        route.continue_()
    page.unroute(TILE_URL)
    page.wait_for_function(TILED_JS, timeout=8000)
    page.wait_for_function(LOADED_JS, timeout=8000)
    page.wait_for_timeout(600)


def picture(bar):
    return [(image['tile'], image['src']) for image in bar]


def swap_single(env, page, ctx):
    target = stage(env, ctx, '한 장에서 띠로 바꾸기')
    strips = []
    page.route(STRIPS_URL, lambda route: strips.append(route))
    open_zoomed(env, page, target)
    held = hold_tiles(page)
    for route in strips:
        route.continue_()
    page.unroute(STRIPS_URL)
    wait_held(page, held)
    shot(page, ctx, 'held')
    for cut in ('c_long', 'c_move'):
        bar = page.evaluate(BAR_JS, cut)
        single = len(bar) == 1 and bar[0]['tile'] is None and bar[0]['loaded']
        tiled = bool(bar) and all(image['tile'] is not None and image['loaded'] for image in bar)
        check(single or tiled, f'칸 그림이 오는 동안 {cut} 막대가 한 장도 다 읽힌 띠도 아닙니다: {len(bar)}장 중 {sum(image["loaded"] for image in bar)}장 읽힘')
    release_tiles(page, held)


def swap_zoom(env, page, ctx):
    target = stage(env, ctx, '맞춤에서 확대하기')
    open_editor(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    page.get_by_role('button', name='전체 맞춤').click()
    page.wait_for_timeout(1500)
    page.wait_for_function(LOADED_JS)
    before = {cut: picture(page.evaluate(BAR_JS, cut)) for cut in ('c_long', 'c_move')}
    held = hold_tiles(page)
    for _ in range(4):
        page.get_by_role('button', name='확대').click()
        page.wait_for_timeout(150)
    wait_held(page, held)
    shot(page, ctx, 'held')
    during = {cut: (page.evaluate(BAR_JS, cut), page.evaluate(COVER_JS, cut)) for cut in before}
    release_tiles(page, held)
    for cut, (bar, cover) in during.items():
        answer = dict(picture(page.evaluate(BAR_JS, cut)))
        old = picture(bar) == before[cut]
        new = all(image['tile'] is not None and answer.get(image['tile']) == image['src'] for image in bar)
        read = bool(bar) and all(image['loaded'] for image in bar)
        covered = bar[0]['tile'] is None or cover['gap'] <= 1 if bar else False
        check((old or new) and read and covered, f'확대 중 {cut} 막대가 이전 모습도 정답 띠도 아닙니다: {len(bar)}장 중 {sum(image["loaded"] for image in bar)}장 읽힘, 이전 모습 {old}, 정답 주소 {new}, 빈 폭 {cover["gap"]}')


STATES = [
    ('strip-swap-single', swap_single, [1440], ()),
    ('strip-swap-zoom', swap_zoom, [1440, 390], ()),
    ('strip-tiles', tiles, [1440, 390], ()),
    ('strip-tiles-max-zoom', tiles_max_zoom, [1440], ()),
    ('strip-move-scroll', move_scroll, [1440], ()),
    ('strip-trim-scroll', trim_scroll, [1440], ()),
    ('strip-audio-scroll', audio_scroll, [1440], ()),
    ('strip-focus-14', focus_14, [1440], ()),
    ('strip-escape-15', escape_15, [1440], ()),
    ('strip-narrow-16', narrow_16, [360], ()),
    ('strip-error-17', error_17, [1440], STRIP_FAILED),
    ('strip-resize-18', resize_18, [1440], ()),
]
STATES = [(name, fn, widths, (*allow, *STACKED)) for name, fn, widths, allow in STATES]
