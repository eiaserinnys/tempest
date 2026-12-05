import re
import time

import probe_editor as editor
import probe_insert as insert
import probe_shorts as shorts
from probe_support import check, json_route

LAYOUT_JS = '''() => {
  const drawer = document.querySelector('.drawer'); const grid = drawer.querySelector('.drawer-grid'); const g = grid.getBoundingClientRect();
  const inside = (r) => r.top >= g.top - 0.5 && r.bottom <= g.bottom + 0.5;
  const preview = drawer.querySelector('.drawer-preview'); const p = preview.getBoundingClientRect(); const player = preview.querySelector('.clip-player').getBoundingClientRect();
  const frame = (drawer.closest('.dock') || drawer).getBoundingClientRect(); const floor = Math.min(p.bottom, player.bottom, frame.bottom, innerHeight);
  const parts = [...preview.querySelectorAll('.clip-bar > button, .clip-bar > span:not(.sp), .btn')].filter((el) => el.getClientRects().length).map((el) => ({ el, r: el.getBoundingClientRect(), name: el.textContent || el.getAttribute('aria-label') }));
  const covered = parts.filter((a) => parts.some((b) => a !== b && a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5)).map((a) => a.name);
  const clipped = parts.filter((a) => a.el.scrollWidth > a.el.clientWidth + 1 || a.r.left < p.left - 0.5 || a.r.right > p.right + 0.5 || a.r.top < p.top - 0.5 || a.r.bottom > floor + 0.5).map((a) => a.name);
  const seen = (sel) => { const r = drawer.querySelector(sel).getBoundingClientRect(); return r.top >= Math.max(0, drawer.getBoundingClientRect().top) - 0.5 && r.bottom <= innerHeight + 0.5; };
  return { full: [...grid.querySelectorAll('.scene-tile')].filter((t) => inside(t.getBoundingClientRect())).length, covered, clipped, scrolls: drawer.scrollHeight > drawer.clientHeight + 1,
    top: seen('.picker-btn') && seen('input[type=search]'), chosen: inside(grid.querySelector('.scene-tile.on').getBoundingClientRect()), width: p.width };
}'''


def check_layout(page, what, want, fixed=False):
    insert_preview = insert.preview(page)
    insert_preview.wait_for()
    page.mouse.move(4, 4)
    page.wait_for_timeout(300)
    got = page.evaluate(LAYOUT_JS)
    check(got['full'] >= want, f'{what}: 온전한 타일이 {got["full"]}개입니다(기대 {want} 이상)')
    check(got['covered'] == [] and got['clipped'] == [], f'{what}: 재생 줄이 가려지거나 잘립니다 {got["covered"]} {got["clipped"]}')
    check(got['chosen'], f'{what}: 고른 타일이 격자 밖입니다')
    if fixed:
        check(not got['scrolls'] and got['top'], f'{what}: 서랍 자체가 스크롤되거나 소스 고르기와 검색이 안 보입니다')
    return got


WIDE_JS = '''() => {
  const grid = document.querySelector('.drawer-grid'); const g = grid.getBoundingClientRect(); const preview = document.querySelector('.drawer-preview'); const p = preview.getBoundingClientRect();
  const v = preview.querySelector('video, .thumb-blank').getBoundingClientRect();
  return { cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length, video: v.height, left: Math.abs(p.left - g.left), right: Math.abs(p.right - g.right),
    center: Math.abs((v.left + v.right) / 2 - (p.left + p.right) / 2) };
}'''


EDGE_JS = '''() => {
  const player = document.querySelector('.drawer-preview .clip-player').getBoundingClientRect(); const play = document.querySelector('.drawer-preview .clip-bar button').getBoundingClientRect();
  const add = document.querySelector('.drawer-preview .clip-bar > .btn.primary'); const a = add.getBoundingClientRect(); const style = getComputedStyle(add);
  const reach = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
  const video = document.querySelector('.drawer-preview video, .drawer-preview .thumb-blank').getBoundingClientRect();
  return { before: (video.right <= play.left ? video.left : play.left) - player.left, after: player.right - a.right, ring: add.matches(':focus-visible') && style.outlineStyle !== 'none', right: a.right + reach - player.right, bottom: a.bottom + reach - player.bottom };
}'''


LOW_JS = '''() => {
  const drawer = document.querySelector('.drawer'); const preview = drawer.querySelector('.drawer-preview'); const d = drawer.getBoundingClientRect();
  const p = preview.querySelector('.clip-player').getBoundingClientRect(); const v = preview.querySelector('video, .thumb-blank').getBoundingClientRect();
  const a = preview.querySelector('.clip-bar > .btn.primary').getBoundingClientRect(); const play = preview.querySelector('.clip-bar button').getBoundingClientRect();
  return { video: Math.max(0, Math.min(v.bottom, p.bottom, d.bottom) - Math.max(v.top, p.top)), thumb: drawer.querySelector('.scene-tile .thumb').getBoundingClientRect().height,
    margins: v.right <= play.left ? [v.left - p.left, v.top - p.top, p.bottom - v.bottom, p.right - a.right, p.bottom - a.bottom] : null,
    unit: parseFloat(getComputedStyle(drawer).getPropertyValue('--sp-1')) };
}'''


def low_problem(page, what):
    insert.preview(page).wait_for()
    page.mouse.move(4, 4)
    page.wait_for_timeout(300)
    got = page.evaluate(LOW_JS)
    if got['video'] < got['thumb'] - 0.5:
        return [f'{what} 영상 {got["video"]:.0f}px(썸네일 {got["thumb"]:.0f}px)']
    if got['margins'] and max(abs(m - got['unit']) for m in got['margins']) > 1:
        return [f'{what} 옆 배치 여백 {[round(m) for m in got["margins"]]}']
    return []


def editor_preview(env, page, lib, name, height):
    page.set_viewport_size({'width': 1440, 'height': height})
    target = env.dev.project(f'미리보기 편집 {name} {time.time_ns() % 100000}', 'trailer', insert.CATEGORY)
    env.seed.timeline(target, lib['scenes'], cuts=3)
    editor.open_editor(env, page, target)
    page.wait_for_function('() => document.querySelectorAll(".drawer .scene-tile").length >= 60')
    insert.thumb(page, '보스 돌진').click()
    insert.preview(page).wait_for()


def resized_low(env, page, ctx, lib, margins):
    editor_preview(env, page, lib, '줄이기', 900)
    page.wait_for_function('() => document.querySelector(".drawer-preview video").readyState >= 1')
    page.evaluate('() => { const v = document.querySelector(".drawer-preview video"); v.dataset.kept = "1"; v.currentTime = 0.8; }')
    page.wait_for_timeout(300)
    page.set_viewport_size({'width': 1440, 'height': 720})
    problems = low_problem(page, '900에서 720')
    if not problems:
        check_layout(page, '편집기 900에서 720', 1, True)
        kept = page.evaluate('() => { const v = document.querySelector(".drawer-preview video"); return [v.dataset.kept, v.currentTime, document.querySelector(".drawer .scene-tile.on").textContent]; }')
        check(kept[0] == '1' and abs(kept[1] - 0.8) < 0.1 and '보스 돌진' in kept[2], f'창을 줄이면 고른 타일이나 재생 위치가 바뀝니다: {kept}')
        page.screenshot(path=str(ctx['out'] / 'layout-editor-900-to-720.png'))
        check_add_edge(page, '편집기 900에서 720', margins, ctx['out'] / 'add-focus-editor-900-to-720.png')
        page.set_viewport_size({'width': 1440, 'height': 900})
        page.wait_for_timeout(300)
        height = page.evaluate(LOW_JS)['video']
        check(abs(height - 110) <= 1, f'다시 900으로 늘리면 영상이 {height:.0f}px입니다')
    return problems


GRID_JS = '''() => {
  const grid = document.querySelector('.drawer-grid'); const g = grid.getBoundingClientRect();
  const inside = (el) => { const r = el.getBoundingClientRect(); return r.top >= g.top - 0.5 && r.bottom <= g.bottom + 0.5; };
  const on = grid.querySelector('.scene-tile.on'); const video = document.querySelector('.drawer-preview video');
  return { first: inside(grid.querySelector('.scene-tile')), top: Math.round(grid.scrollTop), chosen: on ? on.textContent : null, inside: on ? inside(on) : false, time: video ? video.currentTime : null };
}'''


def pick_nth(page, index):
    tile = page.locator('.drawer .scene-tile').nth(index)
    tile.scroll_into_view_if_needed()
    if 'on' not in tile.get_attribute('class').split():
        tile.locator('.thumb').click()
    insert.preview(page).wait_for()
    page.mouse.move(4, 4)
    page.wait_for_timeout(300)


def listed_low(env, page, out, lib):
    problems = []
    search = page.get_by_placeholder('씬 찾기')
    for height in (720, 768, 800):
        editor_preview(env, page, lib, f'목록 {height}', height)
        pick_nth(page, 17)
        word = page.evaluate(GRID_JS)['chosen']
        check('검기' in word, f'18번째 타일이 검색어와 맞지 않습니다: {word}')
        for text, what in (('검기', '검색'), ('', '검색 지우기')):
            page.evaluate('() => { document.querySelector(".drawer-grid").scrollTop = 0; }')
            search.fill(text)
            page.wait_for_timeout(400)
            got = page.evaluate(GRID_JS)
            page.screenshot(path=str(out / f'listed-editor-1440x{height}-{"search" if text else "cleared"}.png'))
            if not got['first'] or got['top']:
                problems.append(f'1440x{height} {what} 뒤 격자가 {got["top"]}px 내려갑니다')
    return problems


def shrunk_low(env, page, out, lib):
    problems = []
    for index in (1, 17):
        editor_preview(env, page, lib, f'줄이기 {index}', 900)
        pick_nth(page, index)
        page.wait_for_function('() => document.querySelector(".drawer-preview video").readyState >= 1')
        page.evaluate('() => { document.querySelector(".drawer-preview video").currentTime = 0.8; }')
        chosen = page.evaluate(GRID_JS)['chosen']
        for height in (800, 720, 712):
            page.set_viewport_size({'width': 1440, 'height': height})
            page.wait_for_timeout(400)
            got = page.evaluate(GRID_JS)
            page.screenshot(path=str(out / f'shrunk-editor-{index + 1}-900-to-{height}.png'))
            if not got['inside'] or got['chosen'] != chosen or abs(got['time'] - 0.8) > 0.1:
                problems.append(f'{index + 1}번째 타일, 900에서 {height}: {got}')
    return problems


def check_add_edge(page, what, margins, shot):
    page.keyboard.press('Tab')
    add = page.locator('.drawer-preview .clip-bar > .btn.primary')
    add.focus()
    got = page.evaluate(EDGE_JS)
    page.locator('.drawer-preview').screenshot(path=str(shot))
    add.blur()
    problems = []
    if abs(got['after'] - got['before']) > 1:
        problems.append(f'「넣기」 오른쪽 여백 {got["after"]:.0f}px가 상자 왼쪽 여백 {got["before"]:.0f}px와 다릅니다')
    if not got['ring'] or max(got['right'], got['bottom']) > 0.5:
        problems.append(f'「넣기」 초점 고리가 상자 밖입니다(오른쪽 {got["right"]:.0f}px, 아래 {got["bottom"]:.0f}px, 고리 {got["ring"]})')
    check(not problems, f'{what}: ' + '; '.join(problems))
    margins.append(got['after'])


def widened(page, out, what, separator, name, margins):
    handle = page.get_by_role('separator', name=separator)
    for dx in (0, 160, 320, 2000):
        handle.dblclick()
        if dx:
            box = handle.bounding_box()
            x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.move(x + dx, y, steps=8)
            page.mouse.up()
        if insert.preview(page).count() == 0:
            insert.thumb(page, name).click()
        insert.preview(page).wait_for()
        page.mouse.move(4, 4)
        page.wait_for_timeout(300)
        label = f'{what} 칸 +{dx}'
        got = page.evaluate(WIDE_JS)
        check(got['video'] >= 48, f'{label}: 미리보기 영상 높이가 {got["video"]:.0f}px입니다(열 {got["cols"]})')
        check_layout(page, label, got['cols'] * 2)
        check(max(got['left'], got['right'], got['center']) <= 1, f'{label}: 미리보기 끝선이 격자와 어긋납니다 {got}')
        page.screenshot(path=str(out / f'wide-{what}-{dx}.png'))
        check_add_edge(page, label, margins, out / f'add-focus-{what}-{dx}.png')
    handle.dblclick()


def preview_layout(env, page, ctx):
    lib = insert.library(env)
    page.set_default_timeout(10000)
    margins = []
    for width, height, want in ((1440, 720, 4), (1440, 800, 4), (1440, 900, 4), (1025, 768, 1), (1024, 768, 1)):
        target = insert.project(env, ctx, f'미리보기 {width} {height}')
        page.set_viewport_size({'width': width, 'height': height})
        shorts.open_shorts(env, page, target)
        insert.to_library(page)
        page.wait_for_function('() => document.querySelectorAll(".drawer .scene-tile").length >= 60')
        insert.thumb(page, '보스 돌진').click()
        if width == 1024:
            insert.preview(page).wait_for()
            wide = page.evaluate(LAYOUT_JS)['width']
            check(wide <= 342, f'세로로 쌓은 폭에서 미리보기가 {wide:.0f}px 띠입니다')
        else:
            check_layout(page, f'숏츠 {width}x{height}', want)
        page.screenshot(path=str(ctx['out'] / f'layout-shorts-{width}x{height}.png'))
        if width in (1025, 1024):
            check_add_edge(page, f'숏츠 {width}x{height}', margins, ctx['out'] / f'add-focus-shorts-{width}x{height}.png')
        if (width, height) == (1440, 900):
            widened(page, ctx['out'], 'shorts', '숏츠 목록 크기', '보스 돌진', margins)
    low = []
    for height, want, fixed in ((900, 4, False), (800, 1, True), (768, 1, True), (720, 1, True)):
        editor_preview(env, page, lib, str(height), height)
        check_layout(page, f'편집기 1440x{height}', want, fixed)
        page.screenshot(path=str(ctx['out'] / f'layout-editor-1440x{height}.png'))
        if height == 900:
            widened(page, ctx['out'], 'editor', '편집 씬 목록 크기', '보스 돌진', margins)
        else:
            low += low_problem(page, f'1440x{height}')
            check_add_edge(page, f'편집기 1440x{height}', margins, ctx['out'] / f'add-focus-editor-1440x{height}.png')
    insert.thumb(page, '쓰러짐', 3).click()
    check_layout(page, '아래쪽 타일 고르기', 1, True)
    low += resized_low(env, page, ctx, lib, margins)
    check(not low, '낮은 창 서랍 미리보기: ' + '; '.join(low))
    moved = listed_low(env, page, ctx['out'], lib) + shrunk_low(env, page, ctx['out'], lib)
    check(not moved, '낮은 창 격자 위치: ' + '; '.join(moved))
    check(max(margins) - min(margins) <= 1, f'폭마다 「넣기」 오른쪽 여백이 다릅니다: {margins}')


def scenes_failed(env, page, ctx):
    target = insert.project(env, ctx, '장면 실패')
    page.set_default_timeout(10000)
    page.route('**/api/scenes*', json_route(500, {'error': 'boom'}))
    insert.open_shorts(env, page, ctx, target)
    shorts.radio(page, '왼쪽 보기', '라이브러리')
    alert = page.locator('.drawer').get_by_role('alert')
    alert.wait_for()
    retry = alert.get_by_role('button', name='다시 시도')
    text = page.locator('.drawer').inner_text()
    check(retry.is_visible() and '맞는 씬이 없어요' not in text and not re.search(r'씬 \d', text), f'장면 실패 안내가 다릅니다: {text}')
    check(insert.picker(page).inner_text().strip() == '모든 소스', f'실패 상태에서 소스 수가 보입니다: {insert.picker(page).inner_text()}')
    check(page.evaluate(insert.NO_OVERFLOW_JS) and alert.evaluate('el => [el, ...el.children].every((n) => n.scrollWidth <= n.clientWidth + 1)'), '실패 안내가 넘칩니다')
    page.screenshot(path=str(ctx['out'] / f'scenes-failed-{ctx["width"]}.png'))
    page.unroute('**/api/scenes*')
    retry.click()
    page.wait_for_function('() => document.querySelectorAll(".drawer .scene-tile").length >= 60')
    check(alert.count() == 0 and insert.picker(page).evaluate(insert.FOCUSED_JS), '다시 시도 뒤 격자로 돌아오지 않거나 초점이 사라집니다')


STATES = [
    ('insert-preview', preview_layout, [1440], 'dark', ()),
    ('insert-scenes-failed', scenes_failed, [1440, 1025, 360], 'dark', ('failed',)),
]
