from urllib.parse import unquote

from probe_media import FPS
from probe_source import open_source, server_scenes
from probe_support import LONG_FILE, check, check_inside_window

FRAMES = 300
FOCUSED = 'el => el === document.activeElement'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= window.innerWidth'
MENU = '다시 나누는 방식'
SINGLE = '통 1씬으로 합치기'
EDGES_JS = '''() => {
  const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
  return { left: [rect('.bbar').left, rect('.bbar > .section-label').left, rect('.bstrip-scroll').left],
           right: [rect('.bbar > .btn:last-child').right, rect('.bstrip-scroll').right, rect('.src-top .anchor > .btn').right] };
}'''
ADAPTIVE = '장면 전환으로 다시 나누기'
LULL = '소강 구간으로 다시 나누기'
EARLIER = '경계 1프레임 앞으로 (Shift 10프레임)'
LATER = '경계 1프레임 뒤로 (Shift 10프레임)'
BOXES_JS = '''() => {
  const rect = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  return { button: rect('.src-top .anchor > .btn'), menu: rect('[role=menu]'), panel: rect('.panel.src-frame') };
}'''
BAR_JS = '''() => {
  const bar = document.querySelector('.bbar').getBoundingClientRect();
  return [...document.querySelectorAll('.bbar > *')].map((el) => {
    const r = el.getBoundingClientRect(); return [Math.round(r.left - bar.left), Math.round(r.top - bar.top)];
  });
}'''


def fresh(env, page, ctx, name):
    media, scenes = env.fresh_source(f'{name}_{ctx["width"]}')
    open_source(env, page, media)
    return media, scenes


def button(page, name):
    return page.get_by_role('button', name=name, exact=True)


def boundary(page, number):
    return page.get_by_role('slider', name=f'씬 {number}, {number + 1} 경계')


def rows(page, count):
    page.wait_for_function(f'() => document.querySelectorAll(".srow").length === {count}')


def frame_of(time):
    return time['num'] * FPS / time['den']


def video_frame(page):
    return page.evaluate('() => document.querySelector(".proxy-stage video").currentTime') * FPS


def settled(page):
    page.wait_for_function('() => !document.querySelector(".bsaving:not([hidden])") || getComputedStyle(document.querySelector(".bsaving")).visibility === "hidden"')


def strip_spot(page, frame):
    box = page.locator('.bstrip').bounding_box()
    return {'x': box['width'] * frame / FRAMES, 'y': box['height'] / 2}


def valuenow(page, number, value):
    page.wait_for_function('([label, value]) => document.querySelector(`[role=slider][aria-label="${label}"]`)?.getAttribute("aria-valuenow") === value',
                           arg=[f'씬 {number}, {number + 1} 경계', str(value)])


def pick_mode(page, name):
    button(page, '씬 다시 찾기').click()
    page.get_by_role('menuitem', name=name).click()


def click_split(env, page, ctx):
    media, _ = fresh(env, page, ctx, 'click')
    toggle = button(page, '클릭 나누기')
    toggle.click()
    check(toggle.get_attribute('aria-pressed') == 'true', '「클릭 나누기」가 눌린 상태로 바뀌지 않습니다')
    strip = page.locator('.bstrip')
    spot = strip_spot(page, 125)
    strip.hover(position=spot)
    page.locator('.bguide').wait_for()
    drift = page.locator('.bguide').bounding_box()['x'] - strip.bounding_box()['x'] - spot['x']
    check(abs(drift) <= 3, f'안내선이 커서 자리에 없습니다: {drift}px')
    page.screenshot(path=str(ctx['out'] / f'cut-guide-{ctx["width"]}.png'))
    strip.click(position=spot)
    rows(page, 6)
    starts = [frame_of(s['in_t']) for s in server_scenes(env, media)]
    check(any(abs(start - 125) <= 1 for start in starts), f'누른 프레임에 분할선이 생기지 않았습니다: {starts}')
    check(abs(video_frame(page) - 125) <= 1.5, f'나눈 자리로 이동하지 않습니다: {video_frame(page)}')
    page.keyboard.press('Escape')
    check(toggle.get_attribute('aria-pressed') == 'false' and page.locator('.bguide').count() == 0, 'Esc로 클릭 나누기가 풀리지 않습니다')
    settled(page)
    strip.click(position=strip_spot(page, 190), modifiers=['Shift'])
    rows(page, 7)
    settled(page)
    strip.click(position=strip_spot(page, 250))
    page.wait_for_timeout(400)
    check(len(server_scenes(env, media)) == 7, '클릭 나누기를 끈 뒤의 클릭이 씬을 나눴습니다')


def nudge(env, page, ctx):
    media, _ = fresh(env, page, ctx, 'nudge')
    boundary(page, 1).click()
    value = page.locator('.bbar .step-v')
    check(value.inner_text() == '0:02.00', f'활성 경계 시각이 보이지 않습니다: {value.inner_text()}')
    check(abs(video_frame(page) - 50) <= 0.5, '경계를 누르면 그 프레임을 보여 주지 않습니다')
    later = button(page, LATER)
    check(later.get_attribute('title') == LATER and value.get_attribute('aria-live') == 'polite', '스테퍼의 툴팁이나 값 알림이 빠졌습니다')
    later.click()
    valuenow(page, 1, 51)
    check(later.evaluate(FOCUSED), '미세 이동 뒤 초점이 누른 단추에 없습니다')
    later.click(modifiers=['Shift'])
    valuenow(page, 1, 61)
    button(page, EARLIER).click()
    valuenow(page, 1, 60)
    settled(page)
    check(frame_of(server_scenes(env, media)[0]['out_t']) == 60, '미세 이동이 저장되지 않았습니다')
    check(abs(video_frame(page) - 60) <= 0.5, f'미세 이동한 프레임을 보여 주지 않습니다: {video_frame(page)}')
    later.click()
    later.click()
    later.click()
    valuenow(page, 1, 63)
    settled(page)
    first = page.locator('.srow .sthumb img').first
    check('thumb/' in unquote(first.get_attribute('src')), f'경계를 옮긴 직후에도 낡은 씬 썸네일이 남습니다: {first.get_attribute("src")}')
    env.seed.worker.plans[media['id']] = 'clipping'
    env.seed.worker.drain()
    env.seed.worker.finish_clips(media['id'], env.dev)
    page.wait_for_function('() => decodeURIComponent(document.querySelector(".srow .sthumb img").src).includes("scene/")')
    second = boundary(page, 2)
    second.scroll_into_view_if_needed()
    box = second.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + 20)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] / 2 + 24, box['y'] + 20, steps=4)
    dragged = int(second.get_attribute('aria-valuenow'))
    check(dragged > 95, f'경계를 끌어도 움직이지 않습니다: {dragged}')
    check(abs(video_frame(page) - dragged) <= 0.5, f'끄는 동안 플레이어가 따라오지 않습니다: {video_frame(page)} / {dragged}')
    page.mouse.up()
    settled(page)
    page.wait_for_timeout(300)
    check(abs(frame_of(server_scenes(env, media)[1]['out_t']) - dragged) < 0.5, '끌어 옮긴 경계가 저장되지 않았습니다')


def delete_undo(env, page, ctx):
    media, _ = fresh(env, page, ctx, 'undo')
    undo, redo = button(page, '되돌리기'), button(page, '다시 실행')
    check(undo.get_attribute('aria-disabled') == 'true' and redo.get_attribute('aria-disabled') == 'true', '고치기 전인데 되돌리기가 켜져 있습니다')
    boundary(page, 1).focus()
    page.keyboard.press('Delete')
    rows(page, 4)
    check(len(server_scenes(env, media)) == 4, 'Delete로 지운 경계가 저장되지 않았습니다')
    page.wait_for_function('() => document.activeElement?.getAttribute("role") === "slider"')
    page.keyboard.press('Control+z')
    rows(page, 5)
    settled(page)
    page.keyboard.press('Control+Shift+z')
    rows(page, 4)
    settled(page)
    undo.click()
    rows(page, 5)
    settled(page)
    check(undo.evaluate(FOCUSED), '되돌린 뒤 초점이 「되돌리기」에 없습니다')
    redo.click()
    rows(page, 4)
    settled(page)
    boundary(page, 1).focus()
    page.keyboard.press('Backspace')
    rows(page, 3)
    settled(page)
    page.locator('.srow .sthumb').nth(1).click()
    page.get_by_role('button', name='앞 씬과 합치기').click()
    rows(page, 2)
    settled(page)
    page.keyboard.press('Meta+z')
    rows(page, 3)
    check(len(server_scenes(env, media)) == 3, '되돌린 결과가 저장되지 않았습니다')


def modes(env, page, ctx):
    media, _ = fresh(env, page, ctx, 'modes')
    opener = button(page, '씬 다시 찾기')
    opener.click()
    menu = page.get_by_role('menu', name=MENU)
    items = menu.get_by_role('menuitem')
    check(items.all_inner_texts() == [ADAPTIVE, LULL, SINGLE], f'재분할 방식이 다릅니다: {items.all_inner_texts()}')
    check(items.first.evaluate(FOCUSED), '메뉴를 열었는데 첫 항목에 초점이 없습니다')
    check_inside_window(page, menu, '재분할 메뉴')
    page.screenshot(path=str(ctx['out'] / f'cut-menu-{ctx["width"]}.png'))
    page.keyboard.press('ArrowDown')
    check(items.nth(1).evaluate(FOCUSED), '아래 화살표가 다음 항목으로 가지 않습니다')
    page.keyboard.press('Escape')
    check(menu.count() == 0 and opener.evaluate(FOCUSED), 'Esc로 닫은 뒤 초점이 「씬 다시 찾기」에 없습니다')
    opener.click()
    page.locator('.src-title').click()
    check(menu.count() == 0, '바깥을 눌러도 메뉴가 닫히지 않습니다')
    opener.click()
    page.keyboard.press('Enter')
    page.get_by_text('고친 씬 5개가 바뀌어요').wait_for()
    page.keyboard.press('Enter')
    check(page.get_by_text('고친 씬 5개가 바뀌어요').count() == 0 and opener.evaluate(FOCUSED), '확인 줄에서 Enter가 첫 초점 「취소」를 누르지 않습니다')
    pick_mode(page, SINGLE)
    page.get_by_text('고친 씬 5개가 바뀌어요').wait_for()
    button(page, '그래도 합치기').click()
    rows(page, 1)
    check(len(server_scenes(env, media)) == 1, '통 1씬이 저장되지 않았습니다')
    page.wait_for_function('() => document.activeElement?.textContent.trim() === "씬 다시 찾기"')
    button(page, '되돌리기').click()
    rows(page, 5)
    settled(page)
    env.seed.worker.plans[media['id']] = 'detecting'
    pick_mode(page, ADAPTIVE)
    button(page, '그래도 찾기').click()
    page.get_by_text('씬 찾는 중').wait_for()
    env.seed.worker.drain()
    env.seed.worker.complete_on(env.dev, env.seed.worker.detecting.pop(media['id']), {'scenes': [{'in_frame': 0, 'out_frame': 100}, {'in_frame': 100, 'out_frame': FRAMES}]})
    rows(page, 2)
    opener.wait_for()
    check(button(page, '되돌리기').get_attribute('aria-disabled') == 'true', '다시 찾은 뒤에도 낡은 편집을 되돌릴 수 있습니다')
    page.wait_for_function('() => document.activeElement?.textContent.trim() === "씬 다시 찾기"')


def gap_only(env, page, ctx):
    spare = env.dev.project('틈 시험', 'longform', '원본 시험')
    media = env.seed.media(spare, f'gap_{ctx["width"]}.mp4')
    middle = server_scenes(env, media)[1]
    version = env.dev.call('GET', f'/api/projects/{spare["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{spare["id"]}/batch', {'base_version': version, 'batch_id': f'gap-{media["id"]}', 'ops': [{'op': 'scene.remove', 'target_id': middle['id'], 'expected_rev': middle['rev']}]})
    open_source(env, page, media)
    pick_mode(page, SINGLE)
    page.get_by_text('현재 씬 구성이 바뀌어요').wait_for()
    button(page, '취소').click()
    check(len(server_scenes(env, media)) == 4, '취소했는데 씬이 바뀌었습니다')


def focus_14(env, page, ctx):
    fresh(env, page, ctx, 'focus')
    opener = button(page, '씬 다시 찾기')
    pick_mode(page, SINGLE)
    page.get_by_text('고친 씬 5개가 바뀌어요').wait_for()
    check(button(page, '취소').evaluate(FOCUSED), '확인 줄의 첫 초점이 「취소」가 아닙니다')
    button(page, '취소').click()
    check(opener.evaluate(FOCUSED), '취소 뒤 초점이 「씬 다시 찾기」에 없습니다')
    toggle = button(page, '클릭 나누기')
    toggle.click()
    check(toggle.evaluate(FOCUSED), '「클릭 나누기」를 누른 뒤 초점이 사라집니다')
    toggle.click()
    page.locator('.srow .sthumb').nth(2).click()
    page.locator('.src-title').click()
    for _ in range(5):
        page.keyboard.press('ArrowRight')
    split = page.get_by_role('button', name='여기서 나누기')
    split.click()
    rows(page, 6)
    settled(page)
    check(split.evaluate(FOCUSED), '나눈 뒤 초점이 「여기서 나누기」에 없습니다')
    undo = button(page, '되돌리기')
    undo.click()
    rows(page, 5)
    settled(page)
    check(undo.evaluate(FOCUSED), '되돌릴 것이 없어지자 초점이 사라집니다')


def tab_15(env, page, ctx):
    fresh(env, page, ctx, 'tab')
    edges = page.evaluate(EDGES_JS)
    print(f'가장자리 좌표(px): {edges}')
    check(max(edges['left']) - min(edges['left']) <= 1 and max(edges['right']) - min(edges['right']) <= 1, f'경계 도구 줄의 가장자리 선이 어긋납니다: {edges}')
    boundary(page, 1).click()
    button(page, EARLIER).focus()
    names = []
    for _ in range(6):
        page.keyboard.press('Tab')
        names.append(page.evaluate('() => (document.activeElement.getAttribute("aria-label") || document.activeElement.textContent).trim()'))
    check(names == [LATER, '되돌리기', '다시 실행', '클릭 나누기', '여기서 나누기S', '앞 씬과 합치기M'], f'Tab 순서가 읽는 순서와 다릅니다: {names}')
    toggle = button(page, '클릭 나누기')
    toggle.click()
    opener = button(page, '씬 다시 찾기')
    opener.click()
    page.keyboard.press('Escape')
    check(page.get_by_role('menu').count() == 0 and toggle.get_attribute('aria-pressed') == 'true', '메뉴의 Esc가 바깥 화면까지 바꿉니다')
    opener.click()
    page.keyboard.press('Tab')
    check(page.get_by_role('menu').count() == 0 and opener.evaluate(FOCUSED), 'Tab이 메뉴를 닫고 단추로 돌아오지 않습니다')
    page.keyboard.press('Escape')
    check(toggle.get_attribute('aria-pressed') == 'false', 'Esc로 클릭 나누기가 풀리지 않습니다')


def narrow_16(env, page, ctx):
    spare = env.dev.project('좁은 폭 시험', 'longform', '원본 시험')
    media = env.seed.media(spare, LONG_FILE)
    from probe_media import label_scenes
    label_scenes(env.dev, media)
    open_source(env, page, media)
    boundary(page, 1).click()
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭에서 가로 스크롤이 생깁니다')
    for name in ['되돌리기', '다시 실행', '클릭 나누기', EARLIER, LATER, '씬 다시 찾기']:
        button(page, name).scroll_into_view_if_needed()
        check_inside_window(page, button(page, name), name)
    button(page, '씬 다시 찾기').click()
    check_inside_window(page, page.get_by_role('menu', name=MENU), '좁은 폭 재분할 메뉴')
    check(page.evaluate(NO_OVERFLOW_JS), '메뉴를 열자 가로 스크롤이 생깁니다')
    page.get_by_role('menuitem', name=SINGLE).click()
    ask = page.get_by_role('group', name='씬 다시 찾기 확인')
    ask.wait_for()
    check_inside_window(page, ask, '좁은 폭 확인 줄')
    check(page.evaluate(NO_OVERFLOW_JS), '확인 줄에서 가로 스크롤이 생깁니다')


def error_17(env, page, ctx):
    media, _ = fresh(env, page, ctx, 'error')
    page.route('**/scene_detect', lambda route: route.fulfill(status=500, content_type='application/json', body='{"error": "boom"}'))
    pick_mode(page, SINGLE)
    page.get_by_text('씬을 다시 나누지 못했어요').wait_for()
    check(button(page, '씬 다시 찾기').count() == 1 and page.locator('.srow').count() == 5, '실패 뒤에 다시 시도할 길이 없습니다')
    page.unroute('**/scene_detect')
    pick_mode(page, SINGLE)
    page.get_by_text('고친 씬 5개가 바뀌어요').wait_for()
    button(page, '취소').click()
    page.get_by_role('button', name='알림 닫기').click()
    page.route('**/batch', lambda route: route.fulfill(status=500, content_type='application/json', body='{"error": "boom"}'))
    boundary(page, 1).focus()
    page.keyboard.press('ArrowRight')
    page.get_by_text('저장하지 못해 되돌렸어요').wait_for()
    page.unroute('**/batch')
    page.keyboard.press('ArrowRight')
    valuenow(page, 1, 51)
    settled(page)
    check(frame_of(server_scenes(env, media)[0]['out_t']) == 51, '다시 시도한 저장이 되지 않습니다')


def resize_18(env, page, ctx):
    fresh(env, page, ctx, 'resize')
    boundary(page, 1).click()
    toggle = button(page, '클릭 나누기')
    toggle.click()
    button(page, '씬 다시 찾기').click()
    page.set_viewport_size({'width': 360, 'height': 900})
    page.get_by_role('menu').wait_for(state='detached')
    check(page.evaluate(NO_OVERFLOW_JS), '좁게 바꾸자 가로 스크롤이 생깁니다')
    check(toggle.get_attribute('aria-pressed') == 'true' and page.locator('.bbar .step-v').inner_text() == '0:02.00', '창 크기를 바꾸자 고른 상태가 사라집니다')
    page.set_viewport_size({'width': 1440, 'height': 900})
    check(toggle.get_attribute('aria-pressed') == 'true' and page.evaluate(NO_OVERFLOW_JS), '넓게 되돌리자 배치나 상태가 깨집니다')


def menu_place(env, page, ctx):
    fresh(env, page, ctx, 'place')
    button(page, '씬 다시 찾기').click()
    page.get_by_role('menu', name=MENU).wait_for()
    boxes = page.evaluate(BOXES_JS)
    menu, opener, panel = boxes['menu'], boxes['button'], boxes['panel']
    page.screenshot(path=str(ctx['out'] / f'cut-menu-place-{ctx["width"]}.png'))
    if ctx['width'] == 360:
        check(abs(menu['left'] - opener['left']) <= 1, f'좁은 폭에서 메뉴가 단추 왼쪽 끝에 맞지 않습니다: {boxes}')
        check_inside_window(page, page.get_by_role('menu', name=MENU), '좁은 폭 재분할 메뉴 자리')
        return
    check(abs(menu['right'] - opener['right']) <= 1, f'메뉴 오른쪽 끝이 단추 오른쪽 끝에 맞지 않습니다: {boxes}')
    check(menu['left'] >= panel['left'] and menu['right'] <= panel['right'] and menu['bottom'] <= panel['bottom'], f'메뉴가 원본 패널 밖으로 나갑니다: {boxes}')


def bar_still(env, page, ctx):
    fresh(env, page, ctx, 'still')
    page.evaluate('() => document.fonts.ready.then(() => true)')
    seen = {'경계 안 고름': page.evaluate(BAR_JS)}
    page.locator('.bbar').screenshot(path=str(ctx['out'] / f'cut-bar-idle-{ctx["width"]}.png'))
    boundary(page, 1).click()
    page.wait_for_function('() => document.querySelector(".bbar .step-v").textContent !== "–"')
    seen['경계 고름'] = page.evaluate(BAR_JS)
    page.locator('.bbar').screenshot(path=str(ctx['out'] / f'cut-bar-boundary-{ctx["width"]}.png'))
    button(page, '클릭 나누기').click()
    seen['클릭 나누기'] = page.evaluate(BAR_JS)
    held = []
    page.route('**/batch', lambda route: held.append(route))
    boundary(page, 1).focus()
    with page.expect_request('**/batch'):
        page.keyboard.press('ArrowRight')
    page.locator('.bsaving:not(.idle)').wait_for()
    seen['저장 중'] = page.evaluate(BAR_JS)
    page.locator('.bbar').screenshot(path=str(ctx['out'] / f'cut-bar-saving-{ctx["width"]}.png'))
    held[0].continue_()
    page.unroute('**/batch')
    settled(page)
    moved = {name: places for name, places in seen.items() if places != seen['경계 안 고름']}
    check(not moved, f'도구 줄 자리가 상태에 따라 바뀝니다: 기준 {seen["경계 안 고름"]} / 달라진 상태 {moved}')


def double_split(env, page, ctx):
    refused = []
    page.on('response', lambda response: refused.append(response.status) if response.status >= 400 else None)
    media, _ = fresh(env, page, ctx, 'double')

    def inside_third():
        page.locator('.srow .sthumb').nth(2).click()
        page.locator('.src-title').click()
        for _ in range(5):
            page.keyboard.press('ArrowRight')

    def split_once(count):
        rows(page, count)
        settled(page)
        page.wait_for_timeout(500)
        check(len(server_scenes(env, media)) == count and page.locator('.srow').count() == count, f'두 번 눌러 씬이 두 번 나뉩니다: {len(server_scenes(env, media))}')
        check(not refused and page.locator('.toast').count() == 0, f'두 번 누르자 오류가 납니다: {refused} {page.locator(".toast").all_inner_texts()}')

    inside_third()
    page.get_by_role('button', name='여기서 나누기').dblclick()
    split_once(6)
    page.locator('.srow .sthumb').nth(4).click()
    page.locator('.src-title').click()
    for _ in range(5):
        page.keyboard.press('ArrowRight')
    page.keyboard.press('s')
    page.keyboard.press('s')
    split_once(7)


STATES = [
    ('source-menu-place', menu_place, [1440, 1100, 360], ('menu',)), ('source-bar-still', bar_still, [1440, 1100, 360], ()),
    ('source-double-split', double_split, [1440], ()),
    ('source-click-split', click_split, [1440, 360], ()), ('source-nudge', nudge, [1440, 360], ()), ('source-delete-undo', delete_undo, [1440, 360], ()),
    ('source-modes', modes, [1440, 360], ('conflict', 'menu')), ('source-gap-ask', gap_only, [1440], ('conflict',)),
    ('source-focus-14', focus_14, [1440], ('conflict',)), ('source-tab-15', tab_15, [1440], ()), ('source-narrow-16', narrow_16, [360], ('conflict',)),
    ('source-error-17', error_17, [1440], ('conflict', 'failed', 'toast')), ('source-resize-18', resize_18, [1440], ()),
]
