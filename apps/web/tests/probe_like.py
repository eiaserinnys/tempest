import re
import time

import probe_bin as bin_probe
import probe_editor as editor
from probe_cells import box_of, menu_item
from probe_media import label_scenes
from probe_shorts_seed import Shorts
from probe_support import LONG_FILE, check, check_toast_clear, json_route

CATEGORY = '좋아요 시험'
NAMES = ['boss_rush_take03.mp4', 'field_night_run_05.mp4', 'cave_chase_08.mp4']
LIKE_ROUTE = '**/api/scenes/*/like'
REVERTED = '저장하지 못해 되돌렸어요'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
FOCUSED_JS = '(el) => el === document.activeElement'
AT_JS = '''() => { const at = document.activeElement; const tile = at?.closest('.scene-tile');
  return `${at?.tagName} ${at?.className} ${tile?.querySelector('.tile-label')?.textContent ?? ''}`; }'''
BOXES_JS = '''(tile) => { const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height, width: r.width }; };
  return { dur: box(tile.querySelector('.dur')), like: tile.querySelector('.tile-like') && box(tile.querySelector('.tile-like')), thumb: box(tile.querySelector('.thumb')) }; }'''
UNDER_JS = '([x, y]) => document.elementFromPoint(x, y)?.closest(".thumb, .tile-like")?.className ?? ""'
OUTSIDE_JS = '''(sel) => { const frame = document.querySelector(sel).getBoundingClientRect();
  return [...document.querySelectorAll(`${sel} .drawer-meta > *`)].map((el) => el.getBoundingClientRect()).filter((r) => r.left < frame.left - 1 || r.right > frame.right + 1).length; }'''


def data(env):
    if not hasattr(env, 'like_data'):
        origin = env.dev.project('좋아요 원본', 'longform', CATEGORY)
        media = [env.seed.media(origin, name) for name in NAMES]
        env.like_data = {'origin': origin, 'media': media, 'scenes': {item['id']: label_scenes(env.dev, item) for item in media}}
    return env.like_data


def reset(env, liked=()):
    found = data(env)
    for file, media in enumerate(found['media']):
        for index, scene in enumerate(found['scenes'][media['id']]):
            env.dev.call('PUT', f'/api/scenes/{scene["id"]}/like', {'liked': (file, index) in liked})


def stored(env, file=0):
    return [scene['liked'] for scene in env.dev.call('GET', f'/api/media/{data(env)["media"][file]["id"]}/scenes')]


def becomes(env, page, expected, what):
    for _ in range(50):
        if stored(env) == expected:
            return
        page.wait_for_timeout(100)
    check(False, f'{what}: 서버의 좋아요가 {expected}가 아닙니다: {stored(env)}')


def only(*on):
    return [index in on for index in range(5)]


def project(env, ctx, title, kind='longform'):
    found = data(env)
    target = env.dev.project(f'{title} {ctx["width"]} {time.time_ns() % 100000}', kind, CATEGORY)
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [item['id'] for item in found['media']]})
    scenes = found['scenes'][found['media'][0]['id']]
    if kind == 'longform':
        env.seed.timeline(target, scenes, cuts=1)
    else:
        Shorts(env).batch(target, [{'op': 'cut.add_from_scene', 'args': {'id': 'c_like', 'scene_id': scenes[0]['id']}}])
    return target


def library_path(env, view=''):
    return f'/library?scope={data(env)["origin"]["category_id"]}{view}'


def open_library(env, page, view=''):
    page.goto(f'{env.dev.url}{library_path(env, view)}')
    page.locator('.scene-tile .thumb img').first.wait_for()


def go(page, path):
    page.evaluate('(path) => { history.pushState(null, "", path); dispatchEvent(new PopStateEvent("popstate")); }', path)


def row(page, file=0):
    return page.get_by_role('region', name=NAMES[file]).locator('.scene-tile')


def panel(page):
    return page.locator('.src-panel .scene-tile')


def heart(tile):
    return tile.get_by_role('button', name='좋아요', exact=True)


def pressed(tile):
    return heart(tile).get_attribute('aria-pressed')


def seen(tile):
    return heart(tile).evaluate('el => getComputedStyle(el).opacity')


def chip(page):
    return page.locator('.drawer').get_by_role('button', name='좋아요', exact=True)


def labels(page):
    return page.locator('.src-panel .scene-tile .tile-label').all_inner_texts()


def files(page):
    return sorted(page.locator('.drawer .file-tile .tile-label').all_inner_texts())


def pick_file(page, file=0):
    page.locator('.drawer .file-tile', has_text=NAMES[file]).locator('.thumb').click()
    page.locator('.src-panel .scene-tile').nth(1).wait_for()
    page.locator('.src-panel .scene-tile .thumb img').nth(1).wait_for()


def cuts(env, target):
    return len(editor.doc(env, target)['cuts'])


def shot(page, ctx, name):
    page.screenshot(path=str(ctx['out'] / f'like-{name}-{ctx["width"]}.png'))


def away(page):
    page.mouse.move(0, 0)
    page.evaluate('() => document.activeElement?.blur()')


def drags_from(page, source):
    page.evaluate('() => { window.__drags = 0; if (!window.__counting) { window.__counting = true; document.addEventListener("dragstart", () => window.__drags++, true); } }')
    source.scroll_into_view_if_needed()
    box = source.bounding_box()
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 40, y - 40, steps=8)
    page.mouse.up()
    return page.evaluate('() => window.__drags')


def roundtrip(env, page, ctx):
    reset(env)
    target = project(env, ctx, '좋아요 왕복')
    open_library(env, page)
    tile = row(page).nth(1)
    away(page)
    check(seen(tile) == '0', f'좋아요가 아닌 타일의 하트가 평소에 보입니다: {seen(tile)}')
    tile.locator('.thumb').hover()
    check(seen(tile) == '1', '타일에 포인터를 올려도 하트가 보이지 않습니다')
    shot(page, ctx, 'library-hover')
    heart(tile).click()
    check(pressed(tile) == 'true', '라이브러리에서 누른 하트가 켜지지 않습니다')
    check(tile.locator('.thumb').get_attribute('aria-pressed') == 'false' and page.locator('.lib-detail.empty-detail').count() == 1, '하트를 누르자 타일이 골라졌습니다')
    becomes(env, page, only(1), '라이브러리에서 켬')
    away(page)
    check(seen(tile) == '1' and seen(row(page).nth(2)) == '0', '좋아요인 하트만 늘 보여야 합니다')
    shot(page, ctx, 'library-sources')
    page.get_by_role('radio', name=re.compile('씬 격자')).click()
    page.locator('.scene-grid .scene-tile .thumb img').first.wait_for()
    check(page.locator('.scene-grid .tile-like[aria-pressed="true"]').count() == 1, '씬 격자에 좋아요가 보이지 않습니다')
    shot(page, ctx, 'library-grid')

    go(page, f'/p/{target["id"]}/edit')
    page.locator('.tl-canvas').wait_for()
    pick_file(page)
    check(pressed(panel(page).nth(2)) == 'true', '편집 화면의 같은 씬이 좋아요가 아닙니다')
    check(heart(panel(page).nth(0)).count() == 0, '「전체」 타일에 하트가 있습니다')
    page.reload()
    page.locator('.tl-canvas').wait_for()
    pick_file(page)
    tile = panel(page).nth(2)
    check(pressed(tile) == 'true', '새로고침 뒤 좋아요가 사라졌습니다')
    before = cuts(env, target)
    heart(tile).click()
    check(pressed(tile) == 'false', '편집 화면에서 누른 하트가 꺼지지 않습니다')
    heart(tile).dblclick()
    heart(tile).press('Enter')
    heart(tile).press(' ')
    check(drags_from(page, heart(tile)) == 0, '하트에서 끌기가 시작됩니다')
    if ctx['width'] > 1024:
        heart(tile).drag_to(page.locator('.tl-canvas'))
    becomes(env, page, only(), '편집 화면에서 끔')
    page.wait_for_timeout(300)
    check(drags_from(page, panel(page).nth(3).locator('.thumb')) == 1, '끌기를 세는 방법이 썸네일의 끌기를 놓칩니다')
    check(pressed(tile) == 'false', f'두 번 클릭, Enter, Space, 끌기 뒤 하트가 꺼짐이 아닙니다: {pressed(tile)}')
    check(cuts(env, target) == before, f'하트를 누르거나 끌자 타임라인에 컷이 늘었습니다: {before} -> {cuts(env, target)}')
    check('on' in panel(page).nth(0).get_attribute('class').split() and 'on' not in tile.get_attribute('class').split(), '하트를 누르자 고른 타일이 바뀌었습니다')

    go(page, library_path(env))
    row(page).nth(1).wait_for()
    check(pressed(row(page).nth(1)) == 'false', '편집 화면에서 끈 좋아요가 라이브러리에 남아 있습니다')


def geometry(env, page, ctx):
    reset(env, {(0, 0)})
    editor.open_editor(env, page, project(env, ctx, '하트 자리'))
    pick_file(page)
    for index in range(1, 6):
        tile = panel(page).nth(index)
        tile.scroll_into_view_if_needed()
        away(page)
        still = tile.evaluate(BOXES_JS)
        tile.locator('.thumb').hover()
        boxes = tile.evaluate(BOXES_JS)
        like, dur, thumb = boxes['like'], boxes['dur'], boxes['thumb']
        check(like['right'] <= dur['left'], f'{index}번 타일에서 하트와 길이 배지가 겹칩니다: {like} / {dur}')
        check(abs(like['height'] - dur['height']) <= 0.5 and abs(like['bottom'] - dur['bottom']) <= 0.5 and abs(like['width'] - like['height']) <= 0.5, f'{index}번 타일에서 높이나 바닥선이 다릅니다: {like} / {dur}')
        check(still['dur'] == dur, f'{index}번 타일에서 하트가 나타나며 길이 배지가 움직였습니다: {still["dur"]} -> {dur}')
        check(thumb['left'] <= like['left'] and dur['right'] <= thumb['right'] and dur['bottom'] <= thumb['bottom'], f'{index}번 타일에서 하트 줄이 그림 밖입니다: {boxes}')
        for x, y in ((dur['left'] + dur['width'] / 2, dur['top'] + dur['height'] / 2), (like['left'] - 8, like['top'] + like['height'] / 2), (like['left'] + like['width'] / 2, like['top'] - 8)):
            check(page.evaluate(UNDER_JS, [x, y]) == 'thumb', f'{index}번 타일에서 하트 밖 포인터를 썸네일이 받지 못합니다: {page.evaluate(UNDER_JS, [x, y])}')
    panel(page).nth(1).scroll_into_view_if_needed()
    panel(page).nth(2).locator('.thumb').hover()
    shot(page, ctx, 'panel-hover')


def filtered(env, page, ctx):
    reset(env, {(0, 1), (0, 3), (2, 0)})
    editor.open_editor(env, page, project(env, ctx, '좋아요만'))
    pick_file(page)
    all_files, all_labels = files(page), labels(page)
    check(len(all_files) == 3 and len(all_labels) == 6, f'거르기 전 서랍과 소스 칸이 다릅니다: {all_files} / {all_labels}')
    check(chip(page).get_attribute('aria-pressed') == 'false', '「좋아요」 칩이 처음부터 켜져 있습니다')
    chip(page).click()
    check(chip(page).get_attribute('aria-pressed') == 'true', '「좋아요」 칩이 켜지지 않습니다')
    check(files(page) == sorted([NAMES[0], NAMES[2]]), f'서랍에 좋아요 씬이 있는 파일만 남지 않습니다: {files(page)}')
    check(labels(page) == ['전체', '보스 돌진', '방패 막기'], f'소스 칸에 「전체」와 좋아요 씬만 남지 않습니다: {labels(page)}')
    away(page)
    shot(page, ctx, 'filter-on')
    search = page.get_by_role('searchbox', name='파일 찾기')
    search.fill('cave')
    check(files(page) == [NAMES[2]], f'글 검색과 함께 거르지 않습니다: {files(page)}')
    search.fill('field')
    page.get_by_text('맞는 파일이 없어요').wait_for()
    search.fill('')
    heart(panel(page).nth(1)).click()
    check(labels(page) == ['전체', '방패 막기'], f'좋아요를 끈 씬이 바로 빠지지 않습니다: {labels(page)}')
    chip(page).click()
    check(files(page) == all_files and labels(page) == all_labels, f'칩을 끄면 돌아와야 합니다: {files(page)} / {labels(page)}')


def shorts_filtered(env, page, ctx):
    reset(env, {(0, 1), (2, 0)})
    bin_probe.open_shorts(env, page, project(env, ctx, '숏츠 좋아요만', 'shorts50'), ctx['width'])
    page.locator('.drawer .file-tile').nth(2).wait_for()
    chip(page).click()
    check(files(page) == sorted([NAMES[0], NAMES[2]]), f'숏츠 서랍에 좋아요 파일만 남지 않습니다: {files(page)}')
    pick_file(page)
    check(labels(page) == ['전체', '보스 돌진'], f'숏츠 소스 칸에 좋아요 씬만 남지 않습니다: {labels(page)}')
    check(page.evaluate(NO_OVERFLOW_JS) and page.evaluate(OUTSIDE_JS, '.drawer') == 0, '숏츠 서랍에서 거르기 줄이 넘칩니다')
    away(page)
    shot(page, ctx, 'shorts-filter-on')


def refused_press(page, tile, back, what):
    page.route(LIKE_ROUTE, json_route(500, {'error': 'probe'}))
    heart(tile).click()
    toast = page.locator('.toast', has_text=REVERTED)
    toast.wait_for()
    check(pressed(tile) == back, f'{what}: 실패한 좋아요가 되돌아가지 않습니다: {pressed(tile)}')
    check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 실패 알림에서 가로 넘침이 있습니다')
    page.unroute(LIKE_ROUTE)


def failed(env, page, ctx):
    reset(env, {(0, 3)})
    open_library(env, page)
    tile = row(page).nth(1)
    refused_press(page, tile, 'false', '라이브러리')
    shot(page, ctx, 'failed-library')
    heart(tile).click()
    becomes(env, page, only(1, 3), '실패 뒤 다시 누름')
    check(page.locator('.toast').count() == 0, '다시 누른 뒤에도 실패 알림이 남습니다')

    editor.open_editor(env, page, project(env, ctx, '좋아요 실패'))
    pick_file(page)
    refused_press(page, panel(page).nth(4), 'true', '가로 편집기')
    check_toast_clear(page, ['.transport button'] if ctx['width'] > 1024 else [], '가로 편집기 좋아요 실패')
    shot(page, ctx, 'failed-editor')
    page.get_by_role('button', name='알림 닫기').click()
    check(page.locator('.toast').count() == 0, '실패 알림이 닫히지 않습니다')

    bin_probe.open_shorts(env, page, project(env, ctx, '숏츠 좋아요 실패', 'shorts50'), 390 if ctx['width'] == 360 else ctx['width'])
    pick_file(page)
    refused_press(page, panel(page).nth(4), 'true', '숏츠')
    shot(page, ctx, 'failed-shorts')


def focus_14(env, page, ctx):
    reset(env, {(0, 1), (0, 3)})
    open_library(env, page)
    heart(row(page).nth(2)).click()
    check(heart(row(page).nth(2)).evaluate(FOCUSED_JS), f'14: 라이브러리에서 하트를 누른 뒤 초점이 하트에 없습니다: {page.evaluate(AT_JS)}')
    heart(row(page).nth(2)).click()
    becomes(env, page, only(1, 3), '14: 되돌려 놓기')
    editor.open_editor(env, page, project(env, ctx, '좋아요 초점'))
    pick_file(page)
    chip(page).click()
    check(chip(page).evaluate(FOCUSED_JS), f'14: 칩을 누른 뒤 초점이 칩에 없습니다: {page.evaluate(AT_JS)}')
    heart(panel(page).nth(1)).press('Enter')
    check(labels(page) == ['전체', '방패 막기'] and heart(panel(page).nth(1)).evaluate(FOCUSED_JS), f'14: 빠진 씬 다음 하트로 초점이 가지 않습니다: {page.evaluate(AT_JS)}')
    page.keyboard.press('Enter')
    check(labels(page) == ['전체'] and panel(page).nth(0).locator('.thumb').evaluate(FOCUSED_JS), f'14: 마지막 좋아요를 끈 뒤 「전체」로 초점이 가지 않습니다: {page.evaluate(AT_JS)}')
    becomes(env, page, only(), '14: 두 씬 끔')


def keys_15(env, page, ctx):
    reset(env)
    open_library(env, page)
    first, second = row(page).nth(0), row(page).nth(1)
    first.locator('.thumb').focus()
    page.keyboard.press('Tab')
    check(heart(first).evaluate(FOCUSED_JS) and seen(first) == '1', f'15: 썸네일 다음 Tab이 보이는 하트로 가지 않습니다: {page.evaluate(AT_JS)}')
    shot(page, ctx, 'keys-focus')
    page.keyboard.press(' ')
    check(pressed(first) == 'true', '15: Space로 하트가 켜지지 않습니다')
    page.keyboard.press('Escape')
    check(pressed(first) == 'true' and heart(first).evaluate(FOCUSED_JS), '15: Esc가 하트 상태나 초점을 바꿉니다')
    page.keyboard.press('Tab')
    check(second.locator('.thumb').evaluate(FOCUSED_JS), f'15: 하트 다음 Tab이 다음 썸네일이 아닙니다: {page.evaluate(AT_JS)}')

    target = project(env, ctx, '좋아요 키')
    editor.open_editor(env, page, target)
    pick_file(page)
    before = cuts(env, target)
    tile = panel(page).nth(2)
    tile.locator('.thumb').focus()
    page.keyboard.press('Tab')
    check(heart(tile).evaluate(FOCUSED_JS) and seen(tile) == '1', f'15: 소스 칸에서 썸네일 다음이 하트가 아닙니다: {page.evaluate(AT_JS)}')
    page.keyboard.press('Enter')
    page.wait_for_timeout(300)
    check(pressed(tile) == 'true' and cuts(env, target) == before, '15: 하트의 Enter가 좋아요 대신 컷을 넣었습니다')
    page.get_by_role('radiogroup', name='정렬').get_by_role('radio', name='최근 담은 순').focus()
    page.keyboard.press('Tab')
    check(chip(page).evaluate(FOCUSED_JS), f'15: 정렬 다음 Tab이 「좋아요」 칩이 아닙니다: {page.evaluate(AT_JS)}')
    page.keyboard.press(' ')
    page.keyboard.press('Escape')
    check(chip(page).get_attribute('aria-pressed') == 'true', '15: Space로 칩이 켜지지 않거나 Esc가 끕니다')


def gap_project(env, ctx, title, category, media):
    target = env.dev.project(f'{title} {ctx["width"]} {time.time_ns() % 100000}', 'longform', category)
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [media['id']]})
    view = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')
    ops = [{'op': 'cell.add', 'args': {'id': 'k_like', 'track': 1, 'seq_in': 90, 'seq_out': 200}}]
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': view['version'], 'batch_id': f'like-gap-{time.time_ns()}', 'ops': ops})
    return target


def narrow_16(env, page, ctx):
    category = '시즌 오프닝 트레일러와 업데이트 홍보 영상을 모아 두는 아주 긴 대분류'
    origin = env.dev.project('긴 이름 원본', 'longform', category)
    media = env.seed.media(origin, LONG_FILE)
    env.dev.call('PUT', f'/api/scenes/{label_scenes(env.dev, media)[0]["id"]}/like', {'liked': True})
    for view in ('', '&view=scenes'):
        page.goto(f'{env.dev.url}/library?scope={origin["category_id"]}{view}')
        page.locator('.scene-tile .thumb img').first.wait_for()
        check(page.evaluate(NO_OVERFLOW_JS), f'16: 라이브러리 {view or "소스별"}에서 가로 넘침이 있습니다')
        shot(page, ctx, f'narrow-library{"-grid" if view else ""}')
    target = gap_project(env, ctx, '시즌 오프닝 트레일러 좋아요 거르기 칸 맞춤 세 번째 판', category, media)
    for width in (360, 1100, 1440):
        page.set_viewport_size({'width': width, 'height': 900})
        editor.open_editor(env, page, target)
        box_of(page, 'k_like').get_by_role('button', name='메뉴').click()
        menu_item(page, '칸', '이 칸에 맞는 씬 찾기').click()
        page.locator('.drawer').get_by_text('칸에 맞춤').wait_for()
        chip(page).click()
        check(page.evaluate(NO_OVERFLOW_JS) and page.evaluate(OUTSIDE_JS, '.drawer') == 0, f'16: {width}에서 거르기 줄이 서랍 밖으로 밀립니다')
        chip(page).scroll_into_view_if_needed()
        page.screenshot(path=str(ctx['out'] / f'like-fit-and-chip-{width}.png'))
    page.set_viewport_size({'width': ctx['width'], 'height': 900})


def resize_18(env, page, ctx):
    reset(env, {(0, 1), (0, 3)})
    editor.open_editor(env, page, project(env, ctx, '좋아요 창 크기'))
    pick_file(page)
    chip(page).click()
    search = page.get_by_role('searchbox', name='파일 찾기')
    search.fill('boss')
    for width in (360, 1440):
        page.set_viewport_size({'width': width, 'height': 900})
        page.wait_for_timeout(300)
        check(page.evaluate(NO_OVERFLOW_JS), f'18: {width}에서 가로 넘침이 있습니다')
        check(chip(page).get_attribute('aria-pressed') == 'true' and search.input_value() == 'boss' and labels(page) == ['전체', '보스 돌진', '방패 막기'], f'18: {width}에서 거르기 상태가 바뀝니다: {labels(page)}')
        page.screenshot(path=str(ctx['out'] / f'like-resized-{width}.png'))


FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '좋아요 실패 되돌림을 보이려고 일부러 만든 500 응답'},
          {'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 아래 판을 덮는 것은 의도한 겹침'},
          {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})

EMPTY_CELL = ({'rule': 'overlap', 'selector': '.cell-box > .cell-body', 'why': '빈 칸의 + 단추는 칸 전체를 덮는 고르기 단추 위에 놓인 기존 구조'},)
STATES = [
    ('like-roundtrip', roundtrip, [1440, 360], ()),
    ('like-geometry', geometry, [1440, 360], ()),
    ('like-filter', filtered, [1440, 360], ()),
    ('like-shorts-filter', shorts_filtered, [1440, 390], ()),
    ('like-failed-17', failed, [1440, 360], FAILED),
    ('like-focus-14', focus_14, [1440], ()),
    ('like-keys-15', keys_15, [1440], ()),
    ('like-narrow-16', narrow_16, [360], EMPTY_CELL),
    ('like-resize-18', resize_18, [1440], ()),
]
