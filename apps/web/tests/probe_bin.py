import time

from probe_media import SCENES, FPS, label_scenes
from probe_shorts_seed import Shorts
import probe_shorts as shorts
from probe_support import LONG_FILE, check, json_route

import probe_editor as editor

CATEGORY = '파일 격자 시험'
NAMES = ['boss_rush_take03.mp4', 'field_night_run_05.mp4', 'arena_duel_take12.mp4', 'cave_chase_08.mp4']
SIZES = {1440: 900, 1100: 800, 390: 844, 360: 740}
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
FOCUSED_JS = '(el) => el === document.activeElement'
IMAGES_JS = '() => [...document.querySelectorAll(".drawer .file-tile .thumb img")].map((i) => [i.naturalWidth, i.getBoundingClientRect().width])'
NAMES_JS = '() => [...document.querySelectorAll(".drawer .file-tile .tile-label")].map((el) => el.textContent)'
LIBRARY = '**/api/projects/*/library'
DURATION = 12


def data(env):
    if not hasattr(env, 'bin_data'):
        origin = env.dev.project('격자 원본', 'longform', CATEGORY)
        media = [env.seed.media(origin, name) for name in NAMES]
        scenes = {item['id']: label_scenes(env.dev, item) for item in media}
        long = env.seed.media(origin, LONG_FILE)
        label_scenes(env.dev, long)
        env.bin_data = {'origin': origin, 'media': media, 'scenes': scenes, 'long': long}
    return env.bin_data


def project(env, ctx, name, kind='longform', files=3, cuts=1, extra=()):
    d = data(env)
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', kind, CATEGORY)
    ids = [m['id'] for m in d['media'][:files]] + list(extra)
    if ids:
        env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': ids})
    first = d['scenes'][d['media'][0]['id']]
    if kind == 'longform':
        env.seed.timeline(target, first, cuts=cuts)
    elif cuts:
        Shorts(env).batch(target, [{'op': 'cut.add_from_scene', 'args': {'id': f'c_seed{i}', 'scene_id': first[i]['id']}} for i in range(cuts)])
    return target


def open_trailer(env, page, target, width=1440):
    page.set_viewport_size({'width': width, 'height': SIZES[width]})
    page.set_default_timeout(10000)
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.tl-canvas').wait_for()


def open_shorts(env, page, target, width=1440):
    page.set_viewport_size({'width': width, 'height': SIZES[width]})
    shorts.open_shorts(env, page, target)
    shorts.radio(page, '왼쪽 보기', '라이브러리')


def tiles(page):
    return page.locator('.drawer .file-tile')


def tile(page, name):
    return page.locator('.drawer .file-tile', has_text=name)


def scene_tiles(page):
    return page.locator('.src-panel .scene-tile')


def view_radio(page, name):
    return page.get_by_role('radiogroup', name='가운데 보기').get_by_role('radio', name=name)


def seconds(text):
    minutes, rest = text.strip().split(':')
    return int(minutes) * 60 + float(rest)


def scrub_at(page, file_tile, ratio):
    thumb = file_tile.locator('.thumb')
    box = thumb.bounding_box()
    badge = file_tile.locator('.scrub-time')
    for attempt in range(25):
        page.mouse.move(box['x'] + box['width'] * (ratio + (attempt % 2) * 0.01), box['y'] + box['height'] / 2, steps=3)
        try:
            badge.wait_for(timeout=400)
            break
        except Exception:
            page.mouse.move(2, 2)
    else:
        raise AssertionError('타일 위에서 마우스를 움직여도 시각 배지가 뜨지 않습니다')
    page.mouse.move(box['x'] + box['width'] * ratio, box['y'] + box['height'] / 2, steps=2)
    page.wait_for_timeout(150)
    return seconds(badge.inner_text()), file_tile.locator('.thumb img').get_attribute('src')


def files(env, page, ctx):
    width = ctx['width']
    target = project(env, ctx, '파일 격자')
    open_trailer(env, page, target, width)
    tiles(page).nth(2).wait_for()
    page.wait_for_function('() => [...document.querySelectorAll(".drawer .file-tile .thumb img")].every((i) => i.naturalWidth > 0)')
    check(tiles(page).count() == 3, f'담은 파일 셋만 보여야 합니다: {tiles(page).count()}')
    floor = {1440: 150, 1100: 120, 390: 150}[width]
    sizes = page.evaluate(IMAGES_JS)
    check(len(sizes) == 3 and all(n > 0 and w >= floor for n, w in sizes), f'{width}에서 타일 그림이 {floor}px 이상이 아닙니다: {sizes}')
    check(page.evaluate(NO_OVERFLOW_JS), f'{width}에서 문서 가로 넘침이 있습니다')
    page.screenshot(path=str(ctx['out'] / f'bin-files-{width}.png'))
    if width != 1440:
        return
    names = page.evaluate(NAMES_JS)
    check(sorted(names) == sorted(NAMES[:3]), f'타일 이름이 다릅니다: {names}')
    check(NAMES[3] not in ' '.join(names), '담지 않은 넷째 파일이 보입니다')
    for name in NAMES[:3]:
        one = tile(page, name)
        check(one.locator('.dur').inner_text().strip() == '12.0초', f'{name} 길이 배지가 다릅니다: {one.locator(".dur").inner_text()}')
        check(one.locator('.scene-n').inner_text().strip() == f'씬 {len(SCENES)}', f'{name} 씬 수가 다릅니다: {one.locator(".scene-n").inner_text()}')
        used = one.locator('.used-badge')
        if name == NAMES[0]:
            check(used.count() == 1 and used.inner_text().strip() == '씀 1', f'쓰인 파일에 「씀 1」이 없습니다: {used.count()}')
        else:
            check(used.count() == 0, f'{name}에 「씀」이 붙었습니다')
    first = tile(page, NAMES[0])
    before = first.locator('.thumb img').get_attribute('src')
    low, low_src = scrub_at(page, first, 0.25)
    high, high_src = scrub_at(page, first, 0.75)
    check(abs(low - DURATION * 0.25) <= 1 and abs(high - DURATION * 0.75) <= 1, f'훑어보기 시각이 길이의 25%, 75%가 아닙니다: {low}, {high}')
    check(low_src != before and high_src != low_src, '훑어보기가 그림 주소를 바꾸지 않습니다')
    check(first.locator('.scrub-line').count() == 1, '훑어보기 세로선이 없습니다')
    page.mouse.move(2, 2)
    search = page.get_by_role('searchbox', name='파일 찾기')
    search.fill('arena')
    check(tiles(page).count() == 1 and 'arena' in tiles(page).first.inner_text(), f'찾기에 이름 일부를 치면 타일이 한 개여야 합니다: {tiles(page).count()}')
    search.fill('')
    check(tiles(page).count() == 3, '찾기를 지워도 타일이 돌아오지 않습니다')
    page.get_by_role('radiogroup', name='정렬').get_by_role('radio', name='이름순').click()
    ordered = page.evaluate(NAMES_JS)
    check(ordered == sorted(NAMES[:3]), f'이름순이 아닙니다: {ordered}')


def states(env, page, ctx):
    page.set_default_timeout(10000)
    d = data(env)
    empty = project(env, ctx, '빈 라이브러리', files=0, cuts=0)
    open_trailer(env, page, empty)
    page.get_by_text('아직 담은 파일이 없어요').wait_for()
    link = page.locator('.drawer').get_by_role('link', name='라이브러리에서 담기')
    check(link.get_attribute('href') == f'/library?scope={empty["category_id"]}&to={empty["id"]}', f'담기 링크가 다릅니다: {link.get_attribute("href")}')
    check(tiles(page).count() == 0, '빈 라이브러리에 타일이 있습니다')
    page.screenshot(path=str(ctx['out'] / 'bin-empty.png'))
    target = project(env, ctx, '받기 실패')
    page.route(LIBRARY, lambda route: route.fulfill(status=500, body='{}') if route.request.method == 'GET' else route.continue_())
    open_trailer(env, page, target)
    retry = page.locator('.drawer').get_by_role('button', name='다시 시도')
    retry.wait_for()
    check(tiles(page).count() == 0 and page.evaluate(NO_OVERFLOW_JS), '받기 실패 안내가 다릅니다')
    page.screenshot(path=str(ctx['out'] / 'bin-failed.png'))
    page.unroute(LIBRARY)
    retry.click()
    tiles(page).nth(2).wait_for()
    check(retry.count() == 0, '다시 시도 뒤에도 실패 안내가 남습니다')
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [d['media'][3]['id']]})
    tiles(page).nth(3).wait_for()
    check(tiles(page).count() == 4, '다른 파일을 담아도 새로 고치지 않으면 타일이 늘지 않습니다')
    env.dev.call('DELETE', f'/api/projects/{target["id"]}/library/{d["media"][3]["id"]}', {})
    page.wait_for_function('() => document.querySelectorAll(".drawer .file-tile").length === 3')


def pick_file(page, name):
    tile(page, name).locator('.thumb').click()
    page.locator('.src-panel').wait_for()


def source_view(env, page, ctx):
    d = data(env)
    target = project(env, ctx, '소스 보기')
    open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    page.locator('.clip.cut .clip-body').first.click()
    page.get_by_role('complementary', name='고른 컷').wait_for()
    cuts = len(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['cuts'])
    check(view_radio(page, '소스').is_disabled(), '파일을 고르기 전에는 「소스」가 눌리지 않아야 합니다')
    pick_file(page, NAMES[0])
    check(scene_tiles(page).count() == 1 + len(SCENES), f'오른쪽 칸이 「전체」 하나와 씬 {len(SCENES)}개가 아닙니다: {scene_tiles(page).count()}')
    check(scene_tiles(page).first.inner_text().strip().startswith('전체') or '전체' in scene_tiles(page).first.inner_text(), '맨 앞이 「전체」 타일이 아닙니다')
    widths = page.evaluate('() => [...document.querySelectorAll(".src-panel .scene-tile .thumb")].map((el) => el.getBoundingClientRect().width)')
    check(all(w >= 125 for w in widths), f'오른쪽 칸 타일 그림 폭이 125px 미만입니다: {widths}')
    check(view_radio(page, '소스').get_attribute('aria-checked') == 'true', '보기가 「소스」가 아닙니다')
    video = page.locator('.src-mon video')
    video.wait_for(state='attached')
    page.wait_for_function('() => document.querySelector(".src-mon video").currentTime > 0.1')
    ratio = page.evaluate('() => document.querySelector(".src-mon video").getBoundingClientRect().width / document.querySelector(".ed-main > .pv").getBoundingClientRect().width')
    check(ratio >= 0.8, f'영상 표시 폭이 가운데 칸의 {ratio:.2f}배입니다(0.8 이상이어야 합니다)')
    page.screenshot(path=str(ctx['out'] / 'bin-source-trailer.png'))
    start, end = SCENES[2][0] / FPS, SCENES[2][1] / FPS
    page.evaluate('() => { const v = document.querySelector(".src-mon video"); window.__seeks = []; v.addEventListener("seeked", () => window.__seeks.push(v.currentTime)); }')
    scene_tiles(page).nth(3).locator('.thumb').click()
    page.wait_for_function('() => window.__seeks.length > 0')
    first = page.evaluate('() => window.__seeks[0]')
    check(abs(first - start) <= 1 / FPS + 1e-3, f'셋째 씬이 그 시작 {start}가 아닌 {first}에서 시작합니다')
    page.wait_for_function('([end]) => { const v = document.querySelector(".src-mon video"); return v.paused && v.currentTime >= end - 0.08; }', arg=[end], timeout=15000)
    stopped = page.evaluate('() => document.querySelector(".src-mon video").currentTime')
    check(stopped <= end + 2 / FPS, f'씬 끝 {end}을 지나 {stopped}에서 멈췄습니다')
    slider = page.get_by_role('slider')
    box = slider.bounding_box()
    page.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.wait_for_function('() => Math.abs(document.querySelector(".src-mon video").currentTime - 6) <= 0.5')
    page.keyboard.press('Delete')
    page.wait_for_timeout(500)
    check(len(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['cuts']) == cuts and page.locator('.clip.cut').count() == cuts, '「소스」에서 Delete가 컷을 지웠습니다')
    page.locator('.clip.cut .clip-body').first.click()
    check(view_radio(page, '타임라인').get_attribute('aria-checked') == 'true', '컷을 눌러도 「타임라인」으로 돌아가지 않습니다')
    page.get_by_role('complementary', name='고른 컷').wait_for()
    view_radio(page, '소스').click()
    check(scene_tiles(page).count() == 1 + len(SCENES), '「소스」로 돌아오면 고른 것이 남아 있어야 합니다')

    short = project(env, ctx, '소스 보기 숏츠', kind='shorts50', cuts=2)
    open_shorts(env, page, short)
    frame = page.locator('.vstage').bounding_box()['width']
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    check(scene_tiles(page).count() == 1 + len(SCENES), f'숏츠 오른쪽 칸이 「전체」 하나와 씬 {len(SCENES)}개가 아닙니다')
    check(view_radio(page, '소스').get_attribute('aria-checked') == 'true', '숏츠 보기가 「소스」가 아닙니다')
    page.wait_for_function('() => document.querySelector(".src-mon video").currentTime > 0.1')
    wide = page.evaluate('() => document.querySelector(".src-mon video").getBoundingClientRect().width')
    check(wide > frame, f'숏츠 영상 폭 {wide}이 9:16 틀 {frame}보다 넓지 않습니다')
    page.screenshot(path=str(ctx['out'] / 'bin-source-shorts.png'))
    page.locator('.short-tl .clip.v').first.click()
    check(view_radio(page, '타임라인').get_attribute('aria-checked') == 'true', '숏츠에서 컷을 눌러도 「타임라인」으로 돌아가지 않습니다')


def insert_scene(env, page, ctx):
    d = data(env)
    target = project(env, ctx, '씬 넣기')
    open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    scenes = d['scenes'][d['media'][0]['id']]
    doc = lambda: env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['cuts']
    scene_tiles(page).nth(2).locator('.thumb').click()
    page.get_by_role('button', name='넣기').click()
    shorts.wait_server(lambda: len(doc()), 2, '넣은 뒤 컷 수')
    added = next(c for c in doc() if c['id'] != 'c_seed0')
    chosen = scenes[1]
    check(added['scene'] == chosen['id'] and abs(added['src_in_t']['num'] / added['src_in_t']['den'] - chosen['in_t']['num'] / chosen['in_t']['den']) < 0.01,
          f'넣은 컷이 고른 씬이 아닙니다: {added}')
    check(view_radio(page, '소스').get_attribute('aria-checked') == 'true', '넣은 뒤 보기가 「소스」에 머물지 않습니다')
    slots = [c['slot'] for c in doc() if c['slot']]
    free = next(f'{n * 4}-{n * 4 + 4}' for n in range(8) if not any(s['from_marker'] == n * 4 for s in slots))
    drop = page.locator(f'[data-slot="{free}"]')
    drop.wait_for()
    scene_tiles(page).nth(4).locator('.thumb').drag_to(drop)
    shorts.wait_server(lambda: len(doc()), 3, '끌어 놓은 뒤 컷 수')
    dropped = next(c for c in doc() if c['slot'] and f'{c["slot"]["from_marker"]}-{c["slot"]["to_marker"]}' == free)
    check(dropped['scene'] == scenes[3]['id'], f'끌어 놓은 컷이 그 씬이 아닙니다: {dropped}')
    page.screenshot(path=str(ctx['out'] / 'bin-inserted.png'))


def focus_14(env, page, ctx):
    d = data(env)
    target = project(env, ctx, '초점 14', extra=[d['long']['id']])
    open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    one = tile(page, NAMES[2]).locator('.thumb')
    one.click()
    page.locator('.src-panel').wait_for()
    check(one.evaluate(FOCUSED_JS), '파일 타일을 누른 뒤 초점이 타일을 떠납니다')
    panel_scene = scene_tiles(page).nth(1).locator('.thumb')
    panel_scene.click()
    check(panel_scene.evaluate(FOCUSED_JS), '씬 타일을 누른 뒤 초점이 타일을 떠납니다')
    put = page.get_by_role('button', name='넣기')
    put.click()
    page.wait_for_timeout(400)
    check(put.evaluate(FOCUSED_JS), '넣은 뒤 초점이 「넣기」에 없습니다')
    pick_file(page, LONG_FILE[:20])
    remove = page.get_by_role('button', name='빼기')
    check(remove.is_enabled(), '쓰지 않는 파일의 「빼기」가 눌리지 않습니다')
    remove.click()
    page.wait_for_function('() => document.querySelectorAll(".drawer .file-tile").length === 3')
    check(page.evaluate('() => !!document.activeElement && document.activeElement !== document.body && !!document.activeElement.closest(".drawer, .ed-main")'), '빼고 나서 초점이 사라집니다')
    used = tile(page, NAMES[0]).locator('.thumb')
    used.click()
    check(page.get_by_role('button', name='빼기').is_disabled() and page.get_by_role('button', name='빼기').get_attribute('title'), '쓰는 파일의 「빼기」가 비활성과 까닭이 아닙니다')


def tab_15(env, page, ctx):
    target = project(env, ctx, '탭 15')
    open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    scene_tiles(page).nth(1).locator('.thumb').click()
    page.get_by_role('searchbox', name='파일 찾기').focus()
    seen = []
    for _ in range(40):
        page.keyboard.press('Tab')
        info = page.evaluate('() => { const el = document.activeElement; if (!el || el === document.body) return null; const r = el.getBoundingClientRect(); return { visible: r.width > 0 && r.height > 0 && el.getClientRects().length > 0, hidden: !!el.closest("[hidden]"), label: el.getAttribute("aria-label") || el.textContent.slice(0, 20), top: Math.round(r.top), left: Math.round(r.left) }; }')
        if info:
            seen.append(info)
    check(seen and all(i['visible'] and not i['hidden'] for i in seen), f'보이지 않거나 가려진 요소에 초점이 들어갑니다: {[i for i in seen if not i["visible"] or i["hidden"]]}')
    check(any('넣기' in i['label'] for i in seen), 'Tab으로 「넣기」에 닿지 않습니다')


def narrow_16(env, page, ctx):
    d = data(env)
    target = project(env, ctx, '좁은 폭 16', extra=[d['long']['id']])
    open_trailer(env, page, target, 360)
    tiles(page).nth(3).wait_for()
    check(page.evaluate(NO_OVERFLOW_JS), '360에서 가로 넘침이 있습니다')
    long = tile(page, LONG_FILE[:20])
    check(long.locator('.tile-label').evaluate('el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis"'), '긴 파일 이름이 말줄임되지 않습니다')
    pick_file(page, LONG_FILE[:20])
    page.locator('.src-mon video').wait_for(state='attached')
    check(page.evaluate(NO_OVERFLOW_JS), '360에서 소스 보기가 가로로 넘칩니다')
    over = page.evaluate('() => [...document.querySelectorAll(".src-panel, .src-mon, .src-panel .scene-tile")].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5).length')
    check(over == 0, f'360에서 {over}개 요소가 화면 밖으로 나갑니다')
    page.screenshot(path=str(ctx['out'] / 'bin-narrow-360.png'))


def error_17(env, page, ctx):
    d = data(env)
    target = project(env, ctx, '실패 17', extra=[d['long']['id']])
    open_trailer(env, page, target)
    tiles(page).nth(3).wait_for()
    page.route(f'**/api/projects/{target["id"]}/library/*', lambda route: route.fulfill(status=500, body='{}') if route.request.method == 'DELETE' else route.continue_())
    pick_file(page, LONG_FILE[:20])
    page.get_by_role('button', name='빼기').click()
    page.get_by_text('파일을 빼지 못했어요').wait_for()
    page.wait_for_timeout(300)
    check(tiles(page).count() == 4, '빼기가 실패했는데 타일이 사라집니다')
    page.screenshot(path=str(ctx['out'] / 'bin-remove-failed.png'))
    page.unroute(f'**/api/projects/{target["id"]}/library/*')


def resize_18(env, page, ctx):
    target = project(env, ctx, '창 크기 18')
    open_trailer(env, page, target)
    tiles(page).nth(2).wait_for()
    pick_file(page, NAMES[0])
    page.get_by_role('searchbox', name='파일 찾기').fill('boss')
    scene_tiles(page).nth(2).locator('.thumb').click()
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(300)
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭으로 줄이자 가로 넘침이 생깁니다')
    check(page.get_by_role('searchbox', name='파일 찾기').input_value() == 'boss' and view_radio(page, '소스').get_attribute('aria-checked') == 'true' and scene_tiles(page).count() == 1 + len(SCENES),
          '폭을 바꾸자 찾기 글, 보기, 고른 파일이 바뀝니다')
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.wait_for_timeout(300)
    check(page.get_by_role('searchbox', name='파일 찾기').input_value() == 'boss' and view_radio(page, '소스').get_attribute('aria-checked') == 'true', '다시 넓히자 상태가 바뀝니다')


STATES = [
    ('bin-files', files, [1440, 1100, 390], ()),
    ('bin-states', states, [1440], ('failed',)),
    ('bin-source-view', source_view, [1440], ()),
    ('bin-insert-scene', insert_scene, [1440], ()),
    ('bin-focus-14', focus_14, [1440], ()),
    ('bin-tab-15', tab_15, [1440], ()),
    ('bin-narrow-16', narrow_16, [360], ()),
    ('bin-error-17', error_17, [1440], ('failed', 'toast')),
    ('bin-resize-18', resize_18, [1440], ()),
]
