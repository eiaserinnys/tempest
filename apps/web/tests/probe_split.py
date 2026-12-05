import json

import probe_editor as editor
import probe_final as final
import probe_library as library
import probe_prproj as prproj
import probe_shorts as shorts
import probe_source as source
from probe_media import ffmpeg
from probe_shorts_seed import Shorts, claim_for, finish_render
from probe_support import check


def exercise(page, name, panel, axis, direction):
    handle = page.get_by_role('separator', name=name)
    handle.wait_for(timeout=5000)
    prop = 'width' if axis == 'x' else 'height'
    before = page.locator(panel).first.bounding_box()[prop]
    neighbors = {'.lib-side': '.lib-main', '.lib-detail': '.lib-main', '.slist-wrap': '.src-left', '.bstrip': '.src-body',
                 '.drawer-slot': '.pv', '.insp': '.pv', '.ed-tl': '.ed-main', '.dock': '.mon', '.short-insp': '.mon',
                 '.short-tl': '.short-main', '.final > aside:first-child': '.player-pane',
                 '.final > aside[aria-label="측정치"]': '.player-pane', '.imp-side': '.imp-main'}
    other = page.locator(neighbors[panel]).first if panel in neighbors else None
    other_before = other.bounding_box()[prop] if other else None
    box = handle.bounding_box()
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + (60 * direction if axis == 'x' else 0), y + (60 * direction if axis == 'y' else 0), steps=5)
    page.mouse.up()
    after = page.locator(panel).first.bounding_box()[prop]
    check(abs(after - before - 60) < 3, f'{name}: 끈 만큼 크기가 바뀌지 않았습니다: {before} → {after}')
    if other:
        check(abs(other.bounding_box()[prop] - other_before + 60) < 3, f'{name}: 옆 패널이 끈 만큼 줄지 않았습니다')
    page.reload()
    handle.wait_for()
    restored = page.locator(panel).first.bounding_box()[prop]
    check(abs(restored - after) < 3, f'{name}: 새로고침 뒤 크기가 유지되지 않았습니다')
    handle.dblclick()
    reset = page.locator(panel).first.bounding_box()[prop]
    check(abs(reset - before) < 3, f'{name}: 두 번 누른 뒤 기본값으로 돌아가지 않았습니다')
    handle.focus()
    value = float(handle.get_attribute('aria-valuenow'))
    page.keyboard.press(('ArrowRight' if direction == 1 else 'ArrowLeft') if axis == 'x' else ('ArrowDown' if direction == 1 else 'ArrowUp'))
    check(handle.get_attribute('aria-valuenow') is not None, f'{name}: 조절 값이 없습니다')
    check(float(handle.get_attribute('aria-valuenow')) > value, f'{name}: 화살표 키가 크기를 바꾸지 못했습니다')
    handle.dblclick()
    box = handle.bounding_box()
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - (2000 * direction if axis == 'x' else 0), y - (2000 * direction if axis == 'y' else 0))
    page.mouse.up()
    check(page.locator(panel).first.bounding_box()[prop] >= float(handle.get_attribute('aria-valuemin')) - 2, f'{name}: 최소 크기 밑으로 줄었습니다')
    handle.dblclick()


def library_split(env, page, ctx):
    library.open_library(env, page)
    exercise(page, '라이브러리 거르기 크기', '.lib-side', 'x', 1)
    exercise(page, '라이브러리 상세 크기', '.lib-detail', 'x', -1)


def source_split(env, page, ctx):
    source.open_source(env, page, env.library()['ready'])
    exercise(page, '원본 씬 목록 크기', '.slist-wrap', 'x', -1)
    exercise(page, '원본 씬 경계 높이', '.bstrip', 'y', -1)


def editor_split(env, page, ctx):
    target = editor.project(env, ctx, '패널 크기', cuts=1)
    editor.open_editor(env, page, target)
    exercise(page, '편집 씬 목록 크기', '.drawer-slot', 'x', 1)
    exercise(page, '편집 속성 크기', '.insp', 'x', -1)
    page.locator('.clip.cut .clip-body').first.click()
    page.get_by_role('complementary', name='고른 컷').wait_for()
    exercise(page, '편집 속성 크기', '.insp', 'x', -1)
    exercise(page, '편집 타임라인 높이', '.ed-tl', 'y', -1)
    exercise(page, '편집 트랙 머리 크기', '.tl-heads', 'x', 1)
    page.locator('.tl').evaluate('el => { el.scrollLeft = 300; }')
    page.wait_for_timeout(100)
    head = page.locator('.tl-heads').bounding_box()
    track_handle = page.get_by_role('separator', name='편집 트랙 머리 크기').bounding_box()
    check(abs(track_handle['x'] + track_handle['width'] / 2 - head['x'] - head['width']) < 3, '가로 스크롤 뒤 트랙 경계가 머리에서 벗어났습니다')
    page.locator('.tl').evaluate('el => { el.scrollLeft = 0; }')
    handle = page.get_by_role('separator', name='편집 씬 목록 크기')
    box = handle.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] / 2 + 80, box['y'] + box['height'] / 2, steps=5)
    page.mouse.up()
    print('편집 패널 좌표:', page.evaluate('''() => ['.drawer-slot', '.pv', '.insp'].map(selector => { const r = document.querySelector(selector).getBoundingClientRect(); return {selector, left:r.left, top:r.top, right:r.right, bottom:r.bottom}; })'''), flush=True)


def shorts_split(env, page, ctx):
    target = Shorts(env).project(ctx, '숏츠 패널')
    shorts.open_shorts(env, page, target)
    exercise(page, '숏츠 목록 크기', '.dock', 'x', 1)
    exercise(page, '숏츠 속성 크기', '.short-insp', 'x', -1)
    exercise(page, '숏츠 타임라인 높이', '.short-tl', 'y', -1)
    exercise(page, '숏츠 트랙 머리 크기', '.stl .lh', 'x', 1)


def import_split(env, page, ctx):
    target = env.dev.project('가져오기 크기', 'trailer', '라이브러리 시험')
    prproj.open_import(env, page, target)
    exercise(page, '가져오기 요약 크기', '.imp-side', 'x', -1)


def final_split(env, page, ctx):
    target = Shorts(env).project(ctx, '완성본 크기')
    final.open_final(env, page, target)
    exercise(page, '완성본 출력 크기', '.final > aside:first-child', 'x', 1)
    exercise(page, '완성본 측정치 크기', '.final > aside[aria-label="측정치"]', 'x', -1)


def final_ratio(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '완성본 비율')
    fixture = env.dev.temp / 'fixtures' / 'landscape.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(fixture))
    for _ in final.start(s, target, ['KO']):
        finish_render(env.google, claim_for(env.google, target['id']), fixture)
    def route_result(route):
        response = route.fetch()
        body = response.json()
        body['result']['w'], body['result']['h'] = 1920, 1080
        route.fulfill(response=response, body=json.dumps(body, ensure_ascii=False))
    page.route('**/api/renders/*', route_result)
    final.open_final(env, page, target)
    video = page.locator('.final-video')
    video.wait_for()
    box = video.bounding_box()
    check(abs(box['width'] / box['height'] / (16 / 9) - 1) < .01, f'가로 완성본 비율이 16:9가 아닙니다: {box}')
    page.unroute('**/api/renders/*', route_result)
    page.reload()
    video.wait_for()
    box = video.bounding_box()
    check(abs(box['width'] / box['height'] / (9 / 16) - 1) < .01, f'세로 완성본 비율이 9:16이 아닙니다: {box}')
    page.route('**/api/renders/*', route_result)
    page.reload()
    video.wait_for()


def drawer_search(env, page, ctx):
    target = editor.project(env, ctx, '많은 씬')
    def many(route):
        response = route.fetch()
        scenes = response.json()
        if isinstance(scenes, list):
            scenes = [{**scene, 'id': scene['id'] if i == 0 else f'{scene["id"]}-{i}'} for i in range(5) for scene in scenes]
        route.fulfill(response=response, body=json.dumps(scenes, ensure_ascii=False))
    page.route('**/api/scenes?*', many)
    editor.open_editor(env, page, target)
    page.locator('.drawer .scene-tile').nth(14).wait_for()
    dims = page.locator('.drawer .input.search').evaluate('el => { const r=el.getBoundingClientRect(), input=el.querySelector("input").getBoundingClientRect(); return {height:r.height, input:input.height, delta:Math.abs((r.top+r.bottom-input.top-input.bottom)/2), expected:parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ctl-h"))}; }')
    check(abs(dims['height'] - dims['expected']) < 1 and dims['delta'] < 1, f'씬 찾기 입력 높이 또는 가운데 정렬 오류: {dims}')
    chips = page.locator('.drawer > .chips')
    check(chips.bounding_box()['height'] >= chips.locator('.chip').first.bounding_box()['height'], '많은 씬에서 태그가 눌립니다')


def focus_14(env, page, ctx):
    target = editor.project(env, ctx, '초점 확인', cuts=1)
    editor.open_editor(env, page, target)
    handle = page.get_by_role('separator', name='편집 씬 목록 크기')
    handle.click()
    handle.press('ArrowRight')
    check(handle.evaluate('el => el === document.activeElement'), '경계 조절 뒤 초점이 사라졌습니다')


def tab_15(env, page, ctx):
    library.open_library(env, page)
    handle = page.get_by_role('separator', name='라이브러리 거르기 크기')
    page.evaluate('''() => { const all = [...document.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), [tabindex="0"]')].filter(el => el.getClientRects().length); const handle = document.querySelector('[aria-label="라이브러리 거르기 크기"]'); all[all.indexOf(handle) - 1].focus(); }''')
    page.keyboard.press('Tab')
    check(handle.evaluate('el => el === document.activeElement'), '읽는 순서의 Tab이 경계에 닿지 않습니다')
    handle.press('ArrowRight')
    check(handle.evaluate('el => el === document.activeElement'), '화살표 조절 뒤 초점이 사라졌습니다')
    page.set_viewport_size({'width': 360, 'height': 1000})
    check(not handle.is_visible(), '좁은 화면에서 경계가 숨지 않습니다')


def narrow_16(env, page, ctx):
    target = editor.project(env, ctx, '긴 프로젝트 이름을 가진 합성 화면에서 크기 조절 경계의 좁은 폭 확인', cuts=1)
    editor.open_editor(env, page, target)
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 가로 넘침이 생겼습니다')
    check(page.locator('.splitter:visible').count() == 0, '좁은 폭에 크기 조절 경계가 남아 있습니다')


def error_17(env, page, ctx):
    library.error(env, page, ctx)


def resize_18(env, page, ctx):
    library.resize(env, page, ctx)
    handle = page.get_by_role('separator', name='라이브러리 거르기 크기')
    check(handle.is_visible(), '넓은 폭으로 돌아온 뒤 경계가 없습니다')
    box = handle.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] / 2 + 260, box['y'] + box['height'] / 2, steps=5)
    page.mouse.up()
    wide = page.locator('.lib-side').bounding_box()['width']
    page.set_viewport_size({'width': 1100, 'height': 1000})
    page.wait_for_timeout(150)
    check(page.locator('.lib-main').bounding_box()['width'] >= 359, '창을 줄일 때 가운데 패널의 최소 폭을 지키지 못합니다')
    page.set_viewport_size({'width': 1440, 'height': 1000})
    page.wait_for_timeout(150)
    check(abs(page.locator('.lib-side').bounding_box()['width'] - wide) < 3, '창을 넓힌 뒤 기억한 크기가 돌아오지 않습니다')


STATES = [('split-library', library_split), ('split-source', source_split), ('split-editor', editor_split),
          ('split-shorts', shorts_split), ('split-final', final_split), ('split-import', import_split),
          ('final-ratio', final_ratio), ('drawer-search', drawer_search)]
