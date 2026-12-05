import re
import time

import probe_editor as editor
import probe_shorts as shorts
from probe_media import label_scenes
from probe_shorts_seed import Shorts
from probe_support import LONG_FILE, check, json_route

CATEGORY = '넣기 시험'
SOURCES = [LONG_FILE, 'boss_rush_take03.mp4'] + [f'field_night_run_{n:02d}.mp4' for n in range(3, 14)]
BOTTOMS_JS = '''(sels) => Object.fromEntries(sels.map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [s, { top: r.top, bottom: r.bottom, height: r.height }]; }))'''
SCROLLS_JS = '(el) => el.scrollHeight > el.clientHeight + 1'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
SQUASHED_JS = '''() => [...document.querySelectorAll('.cut-row')].filter((row) => row.querySelector('.cut-text').getBoundingClientRect().bottom > row.getBoundingClientRect().bottom + 0.5
  || row.querySelector('.cut-text').getBoundingClientRect().top < row.getBoundingClientRect().top - 0.5).length'''
FOCUSED_JS = '(el) => el === document.activeElement'
HEIGHTS = {1440: 900, 1920: 1080, 1025: 768, 360: 740}
CHOSEN_JS = '''() => { const grid = document.querySelector('.drawer-grid').getBoundingClientRect(); const tile = document.querySelector('.drawer-grid .scene-tile.on').getBoundingClientRect();
  return tile.top >= grid.top - 0.5 && tile.bottom <= grid.bottom + 0.5; }'''
GHOST_JS = '''() => { const g = document.querySelector('.stl .clip-ghost').getBoundingClientRect();
  return [...document.querySelectorAll('.stl .lane.over .clip.v')].filter((c) => { const r = c.getBoundingClientRect(); return r.left < g.right - 0.5 && g.left < r.right - 0.5; }).map((c) => c.title); }'''
LEFTS_JS = '() => [...document.querySelectorAll(".short-tl .clip.v")].map((c) => c.style.left)'


def library(env):
    if not hasattr(env, 'insert_library'):
        origin = env.dev.project('넣기 원본', 'trailer', CATEGORY)
        scenes = []
        for name in SOURCES:
            media = env.seed.media(origin, name)
            scenes += label_scenes(env.dev, media)
        env.insert_library = {'scenes': scenes, 'first': scenes[:5], 'media': [scenes[i * 5]['media'] for i in range(len(SOURCES))]}
    return env.insert_library


def doc(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']


def ordered(env, target):
    return sorted(doc(env, target)['cuts'], key=lambda c: c['seq_in'])


def project(env, ctx, name, cuts=3, cues=0, kind='ssy_shorts'):
    lib = library(env)
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', kind, CATEGORY)
    ops = [{'op': 'cut.add_from_scene', 'args': {'id': f'c_seed{i}', 'scene_id': lib['scenes'][5 + i % 20]['id']}} for i in range(cuts)]
    ops += [{'op': 'text.add', 'args': {'id': f't_{i}', 'lang': 'KO', 'seq_in': i * 40, 'seq_out': i * 40 + 30, 'text': f'자막 {i + 1}번 눈이 그치지 않던 아침', 'slot': 'caption'}} for i in range(cues)]
    if ops:
        Shorts(env).batch(target, ops)
    return target


def open_shorts(env, page, ctx, target):
    page.set_viewport_size({'width': ctx['width'], 'height': HEIGHTS[ctx['width']]})
    shorts.open_shorts(env, page, target)


def to_library(page):
    shorts.radio(page, '왼쪽 보기', '라이브러리')
    page.locator('.drawer .scene-tile').first.wait_for()


def picker(page):
    return page.locator('.drawer .picker-btn')


def pick_source(page, name):
    picker(page).click()
    page.get_by_role('listbox', name='소스').get_by_role('option', name=re.compile(re.escape(name))).click()


def thumb(page, label, index=0):
    return page.locator('.drawer .scene-tile', has_text=label).nth(index).locator('.thumb')


def preview(page):
    return page.get_by_role('region', name='장면 미리보기')


def put_button(page):
    return preview(page).get_by_role('button', name='넣기')


def wait_count(env, target, want):
    shorts.wait_server(lambda: len(doc(env, target)['cuts']), want, '넣은 뒤 컷 수')


def no_overlap(cuts, what):
    for a, b in zip(cuts, cuts[1:]):
        check(a['seq_out'] <= b['seq_in'], f'{what}: 같은 트랙 컷이 겹칩니다 {a["id"]} {a["seq_in"]}-{a["seq_out"]}, {b["id"]} {b["seq_in"]}')


def check_after(before, after, anchor, what):
    old = [c['id'] for c in before]
    new = [c for c in after if c['id'] not in old]
    check(len(new) == 1, f'{what}: 새 컷이 {len(new)}개입니다')
    new = new[0]
    previous = next(c for c in before if c['id'] == anchor)
    length = new['seq_out'] - new['seq_in']
    check(new['seq_in'] == previous['seq_out'], f'{what}: 새 컷이 {new["seq_in"]}에서 시작합니다(고른 컷 끝 {previous["seq_out"]})')
    for cut in before:
        now = next(c for c in after if c['id'] == cut['id'])
        shift = length if cut['seq_in'] >= previous['seq_out'] else 0
        check(now['seq_in'] == cut['seq_in'] + shift, f'{what}: {cut["id"]}이 {now["seq_in"]}입니다(기대 {cut["seq_in"] + shift})')
    no_overlap(after, what)
    return new


def check_inside_monitor(page, what):
    box = page.evaluate(BOTTOMS_JS, ['.short-main', '.short-main > .dock', '.short-main > .mon', '.short-main > .short-insp'])
    mon = box['.short-main > .mon']
    for name in ('.short-main > .dock', '.short-main > .short-insp'):
        check(box[name]['bottom'] <= mon['bottom'] + 0.5, f'{what}: {name} 아래 끝 {box[name]["bottom"]:.0f}이 가운데 모니터 아래 끝 {mon["bottom"]:.0f}을 넘습니다')
        check(abs(box[name]['top'] - mon['top']) <= 1, f'{what}: {name} 위 끝이 모니터와 다릅니다')
    return mon['height']


def height(env, page, ctx):
    width = ctx['width']
    empty = project(env, ctx, '칸 높이 빈', cuts=1)
    open_shorts(env, page, ctx, empty)
    base = check_inside_monitor(page, '컷 하나')
    target = project(env, ctx, '칸 높이 많은 목록', cuts=32, cues=24)
    open_shorts(env, page, ctx, target)
    page.locator('.cut-row').nth(31).wait_for(state='attached')
    full = check_inside_monitor(page, '컷 32개')
    check(abs(full - base) <= 1, f'컷이 늘자 모니터 높이가 {base:.0f}에서 {full:.0f}로 바뀝니다')
    check(page.locator('.dock-list').evaluate(SCROLLS_JS), '컷 목록이 칸 안에서 스크롤되지 않습니다')
    squashed = page.evaluate(SQUASHED_JS)
    check(squashed == 0, f'칸 안 컷 행 {squashed}개가 눌려 글이 행 밖으로 넘칩니다')
    shorts.radio(page, '고칠 것', '자막')
    page.locator('.cue-row').nth(20).wait_for(state='attached')
    check_inside_monitor(page, '자막 24줄')
    page.screenshot(path=str(ctx['out'] / f'height-cuts-{width}.png'))
    to_library(page)
    page.wait_for_function('() => document.querySelectorAll(".drawer .scene-tile").length >= 60')
    check_inside_monitor(page, '장면 65개')
    check(page.locator('.drawer-grid').evaluate(SCROLLS_JS), '장면 격자가 칸 안에서 스크롤되지 않습니다')
    thumb(page, '보스 돌진').click()
    preview(page).wait_for()
    check_inside_monitor(page, '장면 65개와 미리보기')
    box = page.evaluate(BOTTOMS_JS, ['.short-main > .dock', '.drawer-preview .btn', '.drawer-grid'])
    check(box['.drawer-preview .btn']['bottom'] <= box['.short-main > .dock']['bottom'], '「넣기」 단추가 칸 밖입니다')
    check(box['.drawer-grid']['height'] >= 80, f'미리보기를 열자 장면 격자가 {box[".drawer-grid"]["height"]:.0f}px로 줄었습니다')
    page.mouse.move(4, 4)
    page.screenshot(path=str(ctx['out'] / f'height-library-{width}.png'))


def other_frames(env, page, ctx):
    lib = library(env)
    page.set_viewport_size({'width': ctx['width'], 'height': HEIGHTS[ctx['width']]})
    target = env.dev.project(f'칸 높이 편집 {ctx["width"]} {time.time_ns() % 100000}', 'trailer', CATEGORY)
    env.seed.timeline(target, lib['scenes'], cuts=3)
    editor.open_editor(env, page, target)
    page.wait_for_function('() => document.querySelectorAll(".drawer .scene-tile").length >= 60')
    box = page.evaluate(BOTTOMS_JS, ['.drawer-slot', '.ed-main > .pv', '.ed-main > .insp'])
    for name in ('.drawer-slot', '.ed-main > .insp'):
        check(box[name]['bottom'] <= box['.ed-main > .pv']['bottom'] + 0.5, f'편집기: {name} 아래 끝이 미리보기 칸을 넘습니다 {box}')
    check(page.locator('.drawer-grid').evaluate(SCROLLS_JS), '편집기: 장면 격자가 칸 안에서 스크롤되지 않습니다')
    page.screenshot(path=str(ctx['out'] / f'height-editor-{ctx["width"]}.png'))
    page.goto(f'{env.dev.url}/library?scope={target["category_id"]}&view=scenes')
    page.locator('.lib-scroll .scene-tile').nth(20).wait_for()
    box = page.evaluate(BOTTOMS_JS, ['.lib-main', '.lib'])
    check(box['.lib-main']['bottom'] <= HEIGHTS[ctx['width']] and box['.lib']['bottom'] <= HEIGHTS[ctx['width']] + 0.5, f'라이브러리: 틀이 창보다 깁니다 {box}')


def source(env, page, ctx):
    lib = library(env)
    target = project(env, ctx, '소스 거르기')
    open_shorts(env, page, ctx, target)
    to_library(page)
    page.wait_for_function('() => document.querySelectorAll(".drawer .scene-tile").length >= 60')
    button = picker(page)
    check('모든 소스' in button.inner_text(), f'기본이 모든 소스가 아닙니다: {button.inner_text()}')
    button.focus()
    page.keyboard.press('Enter')
    listbox = page.get_by_role('listbox', name='소스')
    check(listbox.get_by_role('option', name=re.compile('^모든 소스')).evaluate(FOCUSED_JS), '목록을 열었을 때 초점이 고른 항목에 없습니다')
    check(listbox.get_by_role('option').count() == len(SOURCES) + 1, '소스 목록 수가 다릅니다')
    page.keyboard.press('Escape')
    check(listbox.count() == 0 and button.evaluate(FOCUSED_JS), 'Esc로 목록이 닫히고 초점이 돌아오지 않습니다')
    page.keyboard.press('Enter')
    page.screenshot(path=str(ctx['out'] / f'source-list-{ctx["width"]}.png'))
    listbox.get_by_role('option', name=re.compile('boss_rush_take03\\.mp4')).click()
    check(button.evaluate(FOCUSED_JS), '고른 뒤 초점이 소스 단추로 돌아오지 않습니다')
    labels = page.locator('.drawer .scene-tile .tile-label, .drawer .scene-tile .ell').all_inner_texts()
    check(page.locator('.drawer .scene-tile').count() == 5, f'소스로 거른 장면이 5개가 아닙니다: {labels}')
    order = [t.split('\n')[-1] for t in page.locator('.drawer .scene-tile').all_inner_texts()]
    check(order == ['보스 등장', '보스 돌진', '검기 세 번', '방패 막기', '쓰러짐'], f'원본 시간 순이 아닙니다: {order}')
    page.get_by_role('searchbox', name='씬 찾기').fill('보스')
    check(page.locator('.drawer .scene-tile').count() == 3, '글자 검색이 소스 거르기와 함께 걸리지 않습니다')
    page.keyboard.press('Tab')
    pick_source(page, 'field_night_run_05')
    check(page.locator('.drawer .scene-tile').count() == 3 and page.get_by_role('searchbox', name='씬 찾기').input_value() == '보스', '소스를 바꾸자 검색 글이 사라집니다')
    pick_source(page, LONG_FILE)
    check(page.evaluate(NO_OVERFLOW_JS), '긴 파일 이름에서 가로 넘침이 생깁니다')
    check(page.locator('.picker-btn .ell').evaluate('el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis" && el.clientWidth > 80'), '긴 소스 이름이 말줄임되지 않습니다')
    check(page.locator('.drawer').evaluate('el => el.scrollWidth <= el.clientWidth'), '서랍이 가로로 넘칩니다')
    thumb(page, '보스 돌진').click()
    preview(page).wait_for()
    page.screenshot(path=str(ctx['out'] / f'source-preview-{ctx["width"]}.png'))
    picker(page).click()
    page.set_viewport_size({'width': 360 if ctx['width'] > 360 else 1440, 'height': 900})
    page.wait_for_timeout(200)
    check(page.get_by_role('listbox', name='소스').count() == 0, '창 폭을 바꿔도 열린 목록이 남습니다')
    check(LONG_FILE in (picker(page).get_attribute('aria-label') or '') and page.get_by_role('searchbox', name='씬 찾기').input_value() == '보스' and preview(page).count() == 1,
          '창 폭을 바꾸자 고른 소스, 검색 글, 미리보기가 사라집니다')
    check(page.evaluate(NO_OVERFLOW_JS), '창 폭을 바꾼 뒤 가로 넘침이 생깁니다')


def insert_button(env, page, ctx):
    target = project(env, ctx, '넣기 단추')
    open_shorts(env, page, ctx, target)
    page.locator('.cut-row').nth(1).click()
    to_library(page)
    pick_source(page, 'boss_rush_take03.mp4')
    tile = thumb(page, '보스 돌진')
    tile.click()
    preview(page).wait_for()
    check(tile.get_attribute('aria-pressed') == 'true' and tile.evaluate(FOCUSED_JS), '누른 타일이 골라지지 않았거나 초점이 떠났습니다')
    page.wait_for_timeout(100)
    check(put_button(page).evaluate('el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }'), '타일을 누른 뒤 「넣기」 단추가 화면 밖입니다')
    page.screenshot(path=str(ctx['out'] / f'preview-{ctx["width"]}.png'))
    check(page.evaluate(CHOSEN_JS), '미리보기를 열자 고른 타일이 격자 밖으로 나갑니다')
    check('1.8초' in preview(page).inner_text(), f'미리보기 칸에 길이가 없습니다: {preview(page).inner_text()}')
    check(len(doc(env, target)['cuts']) == 3, '타일을 누르기만 했는데 컷이 늘었습니다')
    page.wait_for_function('() => document.querySelector(".drawer-preview video")?.readyState >= 2')
    preview(page).get_by_role('button', name='재생').click()
    page.wait_for_function('() => document.querySelector(".drawer-preview video").currentTime > 0.1')
    preview(page).get_by_role('button', name='멈춤').click()
    before = ordered(env, target)
    button = put_button(page)
    button.click()
    wait_count(env, target, 4)
    first = check_after(before, ordered(env, target), 'c_seed1', '「넣기」')
    page.locator('.short-tl .clip.v').nth(3).wait_for()
    check(button.evaluate(FOCUSED_JS), '넣은 뒤 초점이 「넣기」 단추에 없습니다')
    page.wait_for_function('() => document.querySelectorAll(".short-tl .clip.v")[2].classList.contains("on")')
    before = ordered(env, target)
    button.click()
    wait_count(env, target, 5)
    check_after(before, ordered(env, target), first['id'], '이어 넣기')
    page.locator('.short-tl .clip.v').nth(4).wait_for()
    page.wait_for_function('() => document.querySelectorAll(".short-tl .clip.v")[3].classList.contains("on")')
    page.screenshot(path=str(ctx['out'] / f'inserted-{ctx["width"]}.png'))
    shorts.radio(page, '왼쪽 보기', re.compile('^컷'))
    check(page.locator('.cut-row').nth(3).get_attribute('aria-pressed') == 'true', '넣은 컷이 골라진 채가 아닙니다')
    page.screenshot(path=str(ctx['out'] / f'inserted-cuts-{ctx["width"]}.png'))


def insert_double(env, page, ctx):
    target = project(env, ctx, '두 번 누르기')
    open_shorts(env, page, ctx, target)
    page.locator('.cut-row').nth(0).click()
    to_library(page)
    pick_source(page, 'boss_rush_take03.mp4')
    for count, label, what in ((4, '검기 세 번', '두 번 누르기'), (5, '검기 세 번', '이미 고른 타일 두 번 누르기')):
        before = ordered(env, target)
        anchor = 'c_seed0' if count == 4 else new['id']
        thumb(page, label).dblclick()
        wait_count(env, target, count)
        page.wait_for_timeout(600)
        new = check_after(before, ordered(env, target), anchor, what)
        check(len(doc(env, target)['cuts']) == count, f'{what}: 컷이 두 번 들어갔습니다')
        preview(page).wait_for()
        check(thumb(page, label).get_attribute('aria-pressed') == 'true', f'{what}: 타일이 골라진 채가 아닙니다')
        check(page.evaluate('() => String(getSelection())') == '', f'{what}: 글자가 선택됐습니다')
    before = ordered(env, target)
    thumb(page, '방패 막기').focus()
    page.keyboard.press('Enter')
    wait_count(env, target, 6)
    check_after(before, ordered(env, target), new['id'], 'Enter')
    page.keyboard.press(' ')
    preview(page).wait_for()
    page.keyboard.press('Tab')
    check(page.evaluate('() => !!document.activeElement.closest(".drawer")'), 'Tab이 서랍 밖으로 튑니다')
    for _ in range(12):
        if put_button(page).evaluate(FOCUSED_JS):
            break
        page.keyboard.press('Tab')
    check(put_button(page).evaluate(FOCUSED_JS), 'Tab으로 「넣기」 단추에 닿지 않습니다')


def drag_to_lane(page, label, ratio):
    tile = thumb(page, label)
    tile.scroll_into_view_if_needed()
    box = tile.bounding_box()
    lane = page.locator('.stl .lane:not(.ruler)').first.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.mouse.down()
    x = lane['x'] + lane['width'] * ratio
    page.mouse.move(x - 12, lane['y'] + lane['height'] / 2, steps=8)
    page.mouse.move(x, lane['y'] + lane['height'] / 2, steps=4)
    page.locator('.stl .clip-ghost').wait_for()
    return lane


def check_ghost(page, what):
    hidden = page.evaluate(GHOST_JS)
    check(hidden == [], f'{what}: 놓일 자리 표시가 컷 {hidden}와 겹칩니다')


def insert_drag(env, page, ctx):
    target = project(env, ctx, '끌어 놓기')
    open_shorts(env, page, ctx, target)
    page.get_by_role('button', name='컷 경계에 붙기').click()
    to_library(page)
    pick_source(page, 'boss_rush_take03.mp4')
    before = ordered(env, target)
    total = max(before[-1]['seq_out'], 250)
    boundary = before[0]['seq_out']
    lane = drag_to_lane(page, '보스 돌진', (boundary + 3) / total)
    ghost = page.locator('.stl .clip-ghost').bounding_box()
    check(abs(ghost['x'] - (lane['x'] + lane['width'] * boundary / total)) <= 1.5, f'놓일 자리 표시가 컷 경계에 서지 않습니다: {ghost}')
    check(page.locator('.stl .lane.over').count() == 1, '끄는 동안 영상 레인이 표시되지 않습니다')
    check_ghost(page, '컷 사이로 끌기')
    page.screenshot(path=str(ctx['out'] / f'drag-over-{ctx["width"]}.png'))
    page.mouse.up()
    wait_count(env, target, 4)
    new = check_after(before, ordered(env, target), 'c_seed0', '컷 안에 놓기')
    check(page.locator('.stl .clip-ghost').count() == 0 and page.locator('.stl .lane.over').count() == 0, '놓은 뒤 놓일 자리 표시가 남습니다')
    page.locator('.short-tl .clip.v').nth(3).wait_for()
    page.wait_for_function('() => document.querySelectorAll(".short-tl .clip.v")[1].classList.contains("on")')
    page.screenshot(path=str(ctx['out'] / f'drag-dropped-{ctx["width"]}.png'))
    before = ordered(env, target)
    end = before[-1]['seq_out']
    total = max(end, round(total))
    drag_to_lane(page, '검기 세 번', 0.999)
    page.mouse.up()
    wait_count(env, target, 5)
    after = ordered(env, target)
    check(after[-1]['seq_in'] >= end - 1 and [c['id'] for c in after[:-1]] == [c['id'] for c in before], f'끝 빈 자리에 놓은 컷이 뒤에 서지 않습니다: {after[-1]}')
    no_overlap(after, '끝에 놓기')
    page.locator('.short-tl .clip.v').nth(4).wait_for()
    still = page.evaluate(LEFTS_JS)
    drag_to_lane(page, '방패 막기', 0.3)
    check_ghost(page, '컷 가운데로 끌기')
    check(page.evaluate(LEFTS_JS) != still, '끄는 동안 밀릴 컷이 제자리에 있습니다')
    page.mouse.move(8, 8, steps=6)
    check(page.evaluate(LEFTS_JS) == still, '레인을 벗어나도 밀어 보인 컷이 돌아오지 않습니다')
    page.mouse.up()
    check(page.locator('.stl .clip-ghost').count() == 0, '레인 밖으로 나가도 표시가 남습니다')
    page.wait_for_timeout(300)
    check(len(doc(env, target)['cuts']) == 5 and new['id'] in [c['id'] for c in doc(env, target)['cuts']], '레인 밖에 놓았는데 컷이 늘었습니다')


def editor_flow(env, page, ctx):
    lib = library(env)
    page.set_viewport_size({'width': ctx['width'], 'height': HEIGHTS[ctx['width']]})
    page.set_default_timeout(10000)
    target = env.dev.project(f'씬 찾기 넣기 {ctx["width"]} {time.time_ns() % 100000}', 'trailer', CATEGORY)
    env.seed.timeline(target, lib['scenes'][5:], cuts=2)
    Shorts(env).batch(target, [{'op': 'cut.add_from_scene', 'args': {'id': 'c_four', 'scene_id': lib['scenes'][8]['id'], 'slot': {'from_marker': 12, 'to_marker': 16}}}])
    editor.open_editor(env, page, target)
    editor.select_cut(page, 0)
    pick_source(page, 'boss_rush_take03.mp4')
    thumb(page, '보스 돌진').click()
    preview(page).wait_for()
    page.screenshot(path=str(ctx['out'] / f'editor-preview-{ctx["width"]}.png'))
    put_button(page).click()
    wait_count(env, target, 4)
    cuts = ordered(env, target)
    check(cuts[2]['slot'] == {'from_marker': 8, 'to_marker': 12}, f'고른 컷 뒤 첫 빈 칸(9–13)에 들어가지 않았습니다: {cuts[2]}')
    page.wait_for_function(f'() => document.querySelector(".clip.cut.on")?.dataset.cut === "{cuts[2]["id"]}"')
    page.screenshot(path=str(ctx['out'] / f'editor-inserted-{ctx["width"]}.png'))
    end = cuts[-1]['seq_out']
    thumb(page, '검기 세 번').dblclick()
    wait_count(env, target, 5)
    cuts = ordered(env, target)
    check(cuts[-1]['seq_in'] >= end and cuts[-1].get('slot') == {'from_marker': 16, 'to_marker': 20}, f'내용 끝 뒤 다음 칸(17–21)에 칸으로 묶이지 않았습니다: {cuts[-1]}')
    no_overlap(cuts, '편집기 격자')
    free = env.dev.project(f'격자 없는 넣기 {ctx["width"]} {time.time_ns() % 100000}', 'trailer', CATEGORY)
    Shorts(env).batch(free, [{'op': 'cut.add_from_scene', 'args': {'id': f'c_free{i}', 'scene_id': lib['scenes'][5 + i]['id']}} for i in range(3)])
    editor.open_editor(env, page, free)
    editor.select_cut(page, 0)
    before = ordered(env, free)
    thumb(page, '보스 돌진').focus()
    page.keyboard.press('Enter')
    wait_count(env, free, 4)
    check_after(before, ordered(env, free), 'c_free0', '격자 없는 편집기 Enter')


def failed(env, page, ctx):
    target = project(env, ctx, '넣기 실패')
    open_shorts(env, page, ctx, target)
    page.locator('.cut-row').nth(1).click()
    to_library(page)
    thumb(page, '보스 돌진').click()
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'boom'}))
    put_button(page).click()
    page.get_by_text('서버에 저장하지 못했어요').wait_for()
    page.wait_for_timeout(300)
    check(len(doc(env, target)['cuts']) == 3 and page.locator('.short-tl .clip.v').count() == 3, '저장에 실패했는데 컷이 늘었습니다')
    check(put_button(page).is_enabled() and put_button(page).evaluate(FOCUSED_JS), '실패 뒤 다시 누를 수 없습니다')
    page.screenshot(path=str(ctx['out'] / f'insert-failed-{ctx["width"]}.png'))
    selected = page.evaluate('() => [...document.querySelectorAll(".short-tl .clip.v")].findIndex((el) => el.classList.contains("on"))')
    check(selected == 1, f'저장에 실패하자 고른 컷이 풀렸습니다(고른 칸 {selected})')
    page.unroute('**/api/projects/*/batch')
    before = ordered(env, target)
    put_button(page).click()
    wait_count(env, target, 4)
    check_after(before, ordered(env, target), 'c_seed1', '실패 뒤 다시 넣기')


def loading(env, page, ctx):
    target = project(env, ctx, '서랍 불러오기')
    page.route('**/api/scenes*', lambda route: None)
    open_shorts(env, page, ctx, target)
    shorts.radio(page, '왼쪽 보기', '라이브러리')
    page.locator('.drawer .skeleton').first.wait_for()
    check(picker(page).inner_text().strip() == '모든 소스', f'불러오는 동안 소스 수가 보입니다: {picker(page).inner_text()}')


STATES = [
    ('insert-height', height, [1440, 1920], 'dark', ()),
    ('insert-frames', other_frames, [1440], 'dark', ()),
    ('insert-source', source, [1440, 360], 'dark', ()),
    ('insert-button', insert_button, [1440, 360], 'dark', ()),
    ('insert-double', insert_double, [1440], 'dark', ()),
    ('insert-drag', insert_drag, [1440], 'dark', ()),
    ('insert-editor', editor_flow, [1440, 360], 'dark', ()),
    ('insert-failed', failed, [1440], 'dark', ('failed', 'toast')),
    ('insert-loading', loading, [1440], 'dark', ()),
]
