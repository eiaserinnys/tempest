import time
from fractions import Fraction

from probe_cut_move import center
from probe_drag import hold, release
from probe_editor import doc, open_editor, project, settle
from probe_support import LONG_FILE, check, check_inside_window, json_route

FPS = Fraction(60000, 1001)
FOCUSED_JS = 'el => el === document.activeElement'
EMPTY_CELL = ({'rule': 'overlap', 'selector': '.cell-box > .cell-body', 'why': '빈 칸 전체가 고르기 단추이고 가운데 + 단추를 그 위에 의도해 얹은 기존 구조'},)
OPEN_MENU = ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 요소 메뉴가 뒤 타임라인을 덮는 것은 의도한 겹침'},
             {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 메뉴의 그림자가 덮은 뒤 화면 글자'},
             {'rule': 'contrast', 'selector': '.menu-item[aria-disabled="true"]', 'why': '지금 누를 수 없는 항목의 흐린 글자'})
SAVE_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '저장 실패 안내를 보이려고 일부러 만든 500 응답'},
               {'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 아래 판을 덮는 것은 의도한 겹침'},
               {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})


def batch(env, target, ops):
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'ortho-{time.time_ns()}', 'ops': ops})


def version(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']


def stage(env, ctx, name, extra=()):
    lib = env.library()
    target = project(env, ctx, name, grid=True)
    scenes = lib['scenes']
    music = next(c for c in doc(env, target)['audio']['clips'] if c['id'] == 'a_music')['media']
    cut = lambda cut_id, scene, seq_in: {'op': 'cut.add_from_scene', 'args': {'id': cut_id, 'scene_id': scenes[scene]['id'], 'seq_in': seq_in}}
    cue = lambda cue_id, lang, a, b, text: {'op': 'text.add', 'args': {'id': cue_id, 'lang': lang, 'slot': 'caption', 'seq_in': a, 'seq_out': b, 'text': text}}
    batch(env, target, [
        cut('c_a', 0, 480), cut('c_b', 1, 60), {'op': 'cut.move', 'target_id': 'c_b', 'args': {'track': 2}},
        {'op': 'slate.add', 'args': {'id': 'sl_1', 'bg': 'black', 'slot': {'from_marker': 8, 'to_marker': 12}, 'text': {'KO': '곧 공개'}}},
        {'op': 'cell.add', 'args': {'id': 'k_1', 'track': 2, 'seq_in': 720, 'seq_out': 840}},
        cue('t_ko', 'KO', 600, 780, '검을 들어라'), cue('t_en', 'EN', 900, 1020, 'Raise your blade'),
        {'op': 'audio.set_track', 'args': {'track': 'sfx', 'kind': 'sfx'}},
        {'op': 'audio.add_clip', 'args': {'id': 'a_hit', 'track': 'sfx', 'media': music, 'seq_in': 120, 'seq_out': 420, 'src_in_t': {'num': 2, 'den': 1}}},
        {'op': 'audio.add_track', 'args': {}},
        *extra,
    ])
    return target


def until(env, page, target, ok, what):
    for _ in range(40):
        current = doc(env, target)
        if ok(current):
            return current
        page.wait_for_timeout(150)
    current = doc(env, target)
    raise AssertionError(f'{what}: 저장 문서가 바뀌지 않았습니다: cuts={[(c["id"], c["track"], c["seq_in"], c["seq_out"]) for c in current["cuts"]]} '
                         f'clips={[(c["id"], c["track"], c["seq_in"], c["seq_out"], c["src_in_t"]) for c in current["audio"]["clips"]]}')


def one(document, kind, item_id):
    items = {'cut': document['cuts'], 'clip': document['audio']['clips'], 'cell': document['cells'], 'slate': document['slates']}[kind]
    return next(item for item in items if item['id'] == item_id)


def now(env, target, kind, item_id):
    return one(doc(env, target), kind, item_id)


def source(clip):
    return Fraction(clip['src_in_t']['num'], clip['src_in_t']['den'])


def beat(env, target, count):
    grid = doc(env, target)['markers']['beat_grid']
    return grid['offset_frame'] + round(Fraction(count * 60) / Fraction(grid['bpm']).limit_denominator(1000) * FPS)


def sound(page, clip_id):
    return page.locator(f'.clip.aud[data-clip="{clip_id}"]')


def cut_body(page, cut_id):
    return page.locator(f'[data-cut="{cut_id}"] .clip-body')


def lane(page, name):
    return page.locator(f'.tl-lane[data-track="{name}"]')


def middle(node):
    box = node.bounding_box()
    return box['y'] + box['height'] / 2


def per_frame(page):
    return sound(page, 'a_hit').bounding_box()['width'] / 300


def grip(node):
    box = node.bounding_box()
    return box['x'] + min(box['width'] / 2, 60), box['y'] + box['height'] / 2


def drag_by(page, node, dx, ctrl=False):
    start = center(node)
    hold(page, start, (start[0] + dx, start[1]), mod='Control' if ctrl else None)
    release(page, mod='Control' if ctrl else None)


def tall(page):
    handle = page.get_by_role('separator', name='편집 타임라인 높이')
    handle.focus()
    for _ in range(20):
        handle.press('ArrowUp')
    page.wait_for_function('() => { const tl = document.querySelector(".tl"); return tl.scrollHeight <= tl.clientHeight + 1; }')
    page.evaluate('() => document.activeElement.blur()')


def opened(env, page, target):
    open_editor(env, page, target)
    page.locator('.clip.aud[data-clip="a_hit"]').wait_for()
    tall(page)


def shot(page, ctx, what):
    page.screenshot(path=str(ctx['out'] / f'{ctx["name"]}-{what}-{ctx["width"]}.png'))


def inspector(page, name):
    return page.get_by_role('complementary', name=name)


def track_picker(panel):
    return panel.get_by_role('button', name='트랙 ', exact=False)


def entries(page, name):
    menu = page.get_by_role('menu', name=name, exact=True)
    menu.wait_for(timeout=3000)
    return menu, [(item.inner_text().strip(), item.get_attribute('aria-disabled') == 'true') for item in menu.get_by_role('menuitem').all()]


def right_click(page, node, name):
    node.scroll_into_view_if_needed()
    box = node.bounding_box()
    page.mouse.click(box['x'] + min(box['width'] / 2, 40), box['y'] + box['height'] / 2, button='right')
    return entries(page, name)


def focused(page, selector, what):
    try:
        page.wait_for_function('(selector) => document.activeElement?.matches(selector)', arg=selector, timeout=4000)
    except Exception:
        active = page.evaluate('() => document.activeElement?.outerHTML.slice(0, 140)')
        raise AssertionError(f'{what}: 초점이 {selector}가 아닙니다: {active}')


def audio_track(env, page, ctx):
    target = stage(env, ctx, '오디오 트랙 옮기기')
    opened(env, page, target)
    base = version(env, target)
    start = grip(sound(page, 'a_hit'))
    hold(page, start, (start[0], middle(lane(page, 'A1'))))
    check(page.locator('.tl-lane[data-track="A1"] .clip-ghost').count() == 1, '다른 오디오 줄로 끄는 동안 대상 줄에 놓일 자리 틀이 없습니다')
    check(page.locator('.clip-ghost').count() == 1, '놓일 자리 틀이 하나가 아닙니다')
    shot(page, ctx, 'dragging')
    release(page)
    saved = until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'A1', '세로로만 끌어 A1로 옮기기')
    moved = one(saved, 'clip', 'a_hit')
    check((moved['seq_in'], moved['seq_out']) == (120, 420) and source(moved) == 2, f'트랙 이동이 시간이나 원본을 바꿨습니다: {moved}')
    check(version(env, target) == base + 1, '트랙 이동이 묶음 하나가 아닙니다')
    page.locator('.tl-lane[data-track="A1"] [data-clip="a_hit"]').wait_for()
    focused(page, '[data-clip="a_hit"]', '끌어 옮긴 뒤')

    start = grip(sound(page, 'a_hit'))
    hold(page, start, (start[0] + 4, middle(lane(page, 'V1'))))
    check(page.locator('.tl-lane[data-track="music"] .clip-ghost').count() == 1, '비디오 줄 위로 끌면 가장 가까운 오디오 줄에 틀이 서야 합니다')
    check(page.locator('.tl-lane[data-track="V1"] .clip-ghost, .tl-lane[data-lang] .clip-ghost').count() == 0, '오디오 틀이 비디오나 자막 줄에 섰습니다')
    page.keyboard.press('Escape')
    page.mouse.up()
    page.wait_for_timeout(400)
    check(version(env, target) == base + 1 and page.locator('.clip-ghost').count() == 0, 'Esc로 취소한 끌기가 저장되거나 틀이 남았습니다')

    cue = page.locator('.clip.cue[data-cue="t_ko"]')
    start = center(cue)
    ppf = per_frame(page)
    hold(page, start, (start[0] + 60 * ppf, middle(page.locator('.tl-lane[data-lang="EN"]'))))
    check(page.locator('.tl-lane[data-lang="KO"] .clip-ghost').count() == 1, '자막 틀이 원래 언어 줄에 없습니다')
    release(page)
    saved = until(env, page, target, lambda d: d['texts']['KO'][0]['seq_in'] != 600, '자막 끌기')
    check([c['id'] for c in saved['texts']['KO']] == ['t_ko'] and [c['id'] for c in saved['texts']['EN']] == ['t_en'], f'자막 언어가 바뀌었습니다: {saved["texts"]}')


def audio_newtrack(env, page, ctx):
    target = stage(env, ctx, '오디오 새 트랙')
    open_editor(env, page, target)
    sound(page, 'a_hit').wait_for()
    sound(page, 'a_hit').scroll_into_view_if_needed()
    view = page.locator('.tl').bounding_box()
    start = grip(sound(page, 'a_hit'))
    hold(page, start, (start[0], view['y'] + view['height'] - 6))
    for step in range(12):
        page.mouse.move(start[0] + step % 2, view['y'] + view['height'] - 6)
        page.wait_for_timeout(80)
    check(page.locator('.tl-newrow .clip-ghost').count() == 1, '낮은 타임라인에서 아래 끝으로 끌면 새 트랙 띠까지 따라 내려가야 합니다')
    band = page.locator('.tl-newrow').bounding_box()
    check(band['y'] + band['height'] <= view['y'] + view['height'] + 1, f'새 트랙 띠가 타임라인 밖에 가려집니다: {band} / {view}')
    page.keyboard.press('Escape')
    page.mouse.up()
    check(page.locator('.tl-newrow').count() == 0, 'Esc 뒤에도 새 트랙 띠가 남았습니다')

    tall(page)
    check(page.locator('.tl-newrow').count() == 0, '끌기 전에 새 트랙 띠가 보입니다')
    base = version(env, target)
    start = grip(sound(page, 'a_hit'))
    hold(page, start, (start[0], middle(lane(page, 'A1')) + lane(page, 'A1').bounding_box()['height']))
    check(page.locator('.tl-newrow .clip-ghost').count() == 1, '새 트랙 띠에 놓일 자리 틀이 없습니다')
    check(page.locator('.tl-heads .tl-head.fresh', has_text='새 트랙').count() == 1, '새 트랙 띠의 머리 글이 없습니다')
    check(page.locator('.tl-heads .tl-head').count() == page.locator('.tl-canvas > .tl-lane').count() + 1, '띠의 머리와 줄 수가 어긋납니다')
    shot(page, ctx, 'dragging')
    release(page)
    saved = until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'A2', '새 트랙에 놓기')
    check(saved['audio']['tracks']['A2'] == {'kind': 'sfx', 'level_db': 0} and saved['audio']['order'] == ['music', 'sfx', 'A1', 'A2'], f'새 트랙이 원래와 같은 종류가 아닙니다: {saved["audio"]["tracks"]} {saved["audio"]["order"]}')
    check(version(env, target) == base + 1, '새 트랙 만들기와 옮기기가 한 묶음이 아닙니다')
    page.locator('.tl-lane[data-track="A2"] [data-clip="a_hit"]').wait_for()
    check(page.locator('.tl-newrow').count() == 0, '놓은 뒤에도 새 트랙 띠가 남았습니다')
    page.keyboard.press('Control+z')
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'sfx' and 'A2' not in d['audio']['tracks'], '되돌리기')


def audio_trim_slip(env, page, ctx):
    target = stage(env, ctx, '오디오 다듬기와 슬립')
    opened(env, page, target)
    ppf = per_frame(page)
    check(sound(page, 'a_hit').locator('.edge').count() == 0, '고르지 않은 소리에 손잡이가 있습니다')
    sound(page, 'a_hit').click()
    check(sound(page, 'a_hit').locator('.edge').count() == 2, '고른 소리 클립에 앞뒤 트림 손잡이가 없습니다')
    shot(page, ctx, 'handles')

    drag_by(page, sound(page, 'a_hit').locator('.edge.in'), 90 * ppf)
    saved = until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['seq_in'] != 120, '앞 트림')
    clip = one(saved, 'clip', 'a_hit')
    check(abs(clip['seq_in'] - 210) <= 8 and clip['seq_out'] == 420 and source(clip) == 2 + (clip['seq_in'] - 120) / FPS, f'앞 트림이 시작과 원본 시작을 같은 만큼 바꾸지 않았습니다: {clip}')
    settle(page)
    drag_by(page, sound(page, 'a_hit').locator('.edge.out'), -60 * ppf)
    saved = until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['seq_out'] != 420, '뒤 트림')
    clip_after = one(saved, 'clip', 'a_hit')
    check(clip_after['seq_in'] == clip['seq_in'] and abs(clip_after['seq_out'] - 360) <= 8 and clip_after['src_in_t'] == clip['src_in_t'], f'뒤 트림이 끝만 바꾸지 않았습니다: {clip_after}')
    settle(page)

    drag_by(page, sound(page, 'a_hit'), -60 * ppf, ctrl=True)
    slipped = until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['src_in_t'] != clip_after['src_in_t'], 'Ctrl 끌기 슬립')
    slipped = one(slipped, 'clip', 'a_hit')
    check((slipped['seq_in'], slipped['seq_out']) == (clip_after['seq_in'], clip_after['seq_out']), f'슬립이 놓인 시간을 바꿨습니다: {slipped}')
    check(abs((source(slipped) - source(clip_after)) * FPS - 60) <= 2, f'왼쪽으로 끈 슬립이 원본을 뒤로 보내지 않았습니다: {source(clip_after)} -> {source(slipped)}')
    settle(page)
    page.keyboard.press('Period')
    until(env, page, target, lambda d: source(one(d, 'clip', 'a_hit')) == source(slipped) + 1 / FPS, '마침표 슬립')
    settle(page)
    page.keyboard.press('Shift+Comma')
    until(env, page, target, lambda d: source(one(d, 'clip', 'a_hit')) == source(slipped) - 9 / FPS, 'Shift+쉼표 슬립')
    settle(page)
    drag_by(page, sound(page, 'a_hit'), 900, ctrl=True)
    until(env, page, target, lambda d: 0 <= source(one(d, 'clip', 'a_hit')) < 1 / FPS, '원본 처음에서 멈추는 슬립')
    settle(page)
    version_now = version(env, target)
    page.keyboard.press('Comma')
    page.wait_for_timeout(700)
    check(version(env, target) == version_now, '원본 처음 앞으로 가는 슬립이 저장됐습니다')


def slate_cell(env, page, ctx):
    target = stage(env, ctx, '슬레이트와 칸 옮기기')
    opened(env, page, target)
    ppf = per_frame(page)
    slate = page.locator('[data-slate="sl_1"]')
    span = lambda first, last: (beat(env, target, last) - beat(env, target, first)) * ppf
    drag_by(page, slate, -span(4, 8))
    saved = until(env, page, target, lambda d: one(d, 'slate', 'sl_1')['slot']['from_marker'] != 8, '슬레이트 끌기')
    check(one(saved, 'slate', 'sl_1')['slot'] == {'from_marker': 4, 'to_marker': 8}, f'슬레이트가 비트 단위로 옮겨지지 않았습니다: {one(saved, "slate", "sl_1")}')
    settle(page)
    slate.click()
    check(slate.locator('.edge').count() == 2, '고른 슬레이트에 트림 손잡이가 없습니다')
    drag_by(page, slate.locator('.edge.out'), -span(6, 8))
    until(env, page, target, lambda d: one(d, 'slate', 'sl_1')['slot'] == {'from_marker': 4, 'to_marker': 6}, '슬레이트 뒤 트림')
    settle(page)
    slate.focus()
    page.keyboard.press('Control+ArrowRight')
    until(env, page, target, lambda d: one(d, 'slate', 'sl_1')['slot'] == {'from_marker': 5, 'to_marker': 7}, '슬레이트 키보드 이동')
    settle(page)

    body = page.locator('[data-cell="k_1"] .cell-body')
    box = body.bounding_box()
    start = (box['x'] + 12, box['y'] + box['height'] / 2)
    hold(page, start, (start[0] + 150 * ppf, start[1]))
    check(page.locator('.tl-lane[data-track="V2"] .clip-ghost:not(.blocked)').count() == 1, '빈 칸을 끄는 동안 놓일 자리 틀이 없습니다')
    release(page)
    saved = until(env, page, target, lambda d: one(d, 'cell', 'k_1')['seq_in'] != 720, '빈 칸 끌기')
    cell = one(saved, 'cell', 'k_1')
    check(abs(cell['seq_in'] - 870) <= 8 and cell['seq_out'] - cell['seq_in'] == 120, f'빈 칸이 길이를 지키며 옮겨지지 않았습니다: {cell}')
    settle(page)
    page.locator('[data-cell="k_1"] .cell-body').focus()
    page.keyboard.press('Control+ArrowLeft')
    until(env, page, target, lambda d: one(d, 'cell', 'k_1')['seq_in'] == cell['seq_in'] - 1, '빈 칸 키보드 이동')
    settle(page)
    base = version(env, target)
    box = page.locator('[data-cell="k_1"] .cell-body').bounding_box()
    start = (box['x'] + 12, box['y'] + box['height'] / 2)
    hold(page, start, (start[0] - (cell['seq_in'] - 80) * ppf, start[1]))
    check(page.locator('.clip-ghost.blocked').count() == 1, '컷과 겹치는 자리가 막힘으로 보이지 않습니다')
    release(page)
    page.wait_for_timeout(500)
    check(version(env, target) == base, '막힌 자리에 놓은 칸이 저장됐습니다')


def keys_track(env, page, ctx):
    lib = env.library()
    target = stage(env, ctx, '키보드 트랙 이동', extra=[
        {'op': 'cut.add_from_scene', 'args': {'id': 'c_low', 'scene_id': lib['scenes'][2]['id'], 'seq_in': 960}},
        {'op': 'cut.add', 'args': {'id': 'c_high', 'media': lib['scenes'][3]['media'], 'src_in_t': lib['scenes'][3]['in_t'], 'src_out_t': lib['scenes'][3]['out_t'], 'seq_in': 980, 'track': 2}},
    ])
    opened(env, page, target)
    cut_body(page, 'c_a').click()
    page.keyboard.press('Alt+ArrowUp')
    until(env, page, target, lambda d: one(d, 'cut', 'c_a')['track'] == 2 and one(d, 'cut', 'c_a')['seq_in'] == 480, 'Alt+위로 컷')
    page.locator('.tl-lane[data-track="V2"] [data-cut="c_a"]').wait_for()
    focused(page, '[data-cut="c_a"] .clip-body', 'Alt+위 뒤')
    settle(page)
    base = version(env, target)
    page.keyboard.press('Alt+ArrowUp')
    page.wait_for_timeout(500)
    check(version(env, target) == base, '맨 위 비디오 줄에서 Alt+위가 저장됐습니다')
    page.keyboard.press('Alt+ArrowDown')
    until(env, page, target, lambda d: one(d, 'cut', 'c_a')['track'] == 1, 'Alt+아래로 컷')
    focused(page, '[data-cut="c_a"] .clip-body', 'Alt+아래 뒤')
    settle(page)

    cut_body(page, 'c_low').click()
    base = version(env, target)
    page.keyboard.press('Alt+ArrowUp')
    page.wait_for_timeout(600)
    check(version(env, target) == base and now(env, target, 'cut', 'c_low')['track'] == 1, '겹치는 컷이 위 트랙으로 옮겨졌습니다')

    sound(page, 'a_hit').click()
    page.keyboard.press('Alt+ArrowUp')
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'music', 'Alt+위로 소리')
    page.locator('.tl-lane[data-track="music"] [data-clip="a_hit"]').wait_for()
    focused(page, '[data-clip="a_hit"]', '소리 Alt+위 뒤')
    settle(page)
    base = version(env, target)
    page.keyboard.press('Alt+ArrowUp')
    page.wait_for_timeout(500)
    check(version(env, target) == base, '맨 위 오디오 줄에서 Alt+위가 저장됐습니다')
    page.keyboard.press('Alt+ArrowDown')
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'sfx', 'Alt+아래로 소리')


def follow(env, page, ctx):
    target = stage(env, ctx, '고른 것 따라가기')
    open_editor(env, page, target)
    sound(page, 'a_hit').click()
    try:
        page.wait_for_function('() => +document.querySelector(".pv-stage").dataset.frame === 120', timeout=4000)
    except Exception:
        raise AssertionError(f'소리를 골라도 재생 머리가 시작으로 가지 않습니다: {page.locator(".pv-stage").get_attribute("data-frame")}')
    cut_body(page, 'c_a').click()
    plus = page.get_by_role('button', name='확대', exact=True)
    for _ in range(6):
        if plus.is_enabled():
            plus.click()
    scroll = page.locator('.tl')
    scroll.evaluate('el => { el.scrollLeft = el.scrollWidth; }')
    page.wait_for_timeout(200)
    seen = '() => { const tl = document.querySelector(".tl").getBoundingClientRect(), head = document.querySelector(".tl-heads").getBoundingClientRect(), cut = document.querySelector(\'[data-cut="c_a"]\').getBoundingClientRect(); return cut.right > head.right + 8 && cut.left < tl.right - 8; }'
    check(not page.evaluate(seen), '시험 준비: 컷이 화면 밖으로 가지 않았습니다')
    page.keyboard.press('Control+ArrowRight')
    until(env, page, target, lambda d: one(d, 'cut', 'c_a')['seq_in'] == 481, '컷 키보드 이동')
    try:
        page.wait_for_function(seen, timeout=4000)
    except Exception:
        raise AssertionError('컷을 키보드로 옮겨도 화면이 컷을 따라가지 않습니다')


def choose(page, panel, name):
    track_picker(panel).click()
    page.get_by_role('listbox', name='트랙').get_by_role('option', name=name, exact=True).click()


def inspect(env, page, ctx):
    lib = env.library()
    target = stage(env, ctx, '속성창 트랙', extra=[
        {'op': 'cut.add', 'args': {'id': 'c_high', 'media': lib['scenes'][3]['media'], 'src_in_t': lib['scenes'][3]['in_t'], 'src_out_t': lib['scenes'][3]['out_t'], 'seq_in': 960, 'track': 3}},
    ])
    opened(env, page, target)
    cut_body(page, 'c_a').click()
    panel = inspector(page, '고른 컷')
    panel.wait_for()
    shot(page, ctx, 'open')
    check(track_picker(panel).count() == 1 and track_picker(panel).inner_text().strip() == 'V1', '컷 속성창에 지금 트랙을 보이는 「트랙」 행이 없습니다')
    track_picker(panel).click()
    options = page.get_by_role('listbox', name='트랙').get_by_role('option')
    check([o.inner_text().strip() for o in options.all()] == ['V3', 'V2', 'V1'], f'비디오 트랙만 위에서 아래로 보여야 합니다: {options.all_inner_texts()}')
    shot(page, ctx, 'track-list')
    page.keyboard.press('Escape')
    choose(page, panel, 'V2')
    until(env, page, target, lambda d: one(d, 'cut', 'c_a')['track'] == 2, '속성창에서 컷 트랙 고르기')
    settle(page)

    before = now(env, target, 'cut', 'c_a')
    start = panel.get_by_label('시작', exact=True)
    check(start.input_value() == '480', f'컷 시작 칸이 프레임이 아닙니다: {start.input_value()}')
    start.fill('500')
    start.press('Enter')
    saved = one(until(env, page, target, lambda d: one(d, 'cut', 'c_a')['seq_in'] == 500, '컷 시작 고치기'), 'cut', 'c_a')
    gained = Fraction(saved['src_in_t']['num'], saved['src_in_t']['den']) - Fraction(before['src_in_t']['num'], before['src_in_t']['den'])
    check(saved['seq_out'] == before['seq_out'] and gained == 20 / FPS, f'컷 시작이 끝을 두고 원본 시작을 같이 옮기지 않았습니다: {saved}')
    settle(page)
    end = panel.get_by_label('끝', exact=True)
    end.fill(str(saved['seq_out'] - 30))
    end.press('Enter')
    until(env, page, target, lambda d: one(d, 'cut', 'c_a')['seq_out'] == saved['seq_out'] - 30 and one(d, 'cut', 'c_a')['seq_in'] == 500, '컷 끝 고치기')
    settle(page)

    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    panel.wait_for()
    check(track_picker(panel).inner_text().strip() == 'sfx', '소리 속성창에 지금 트랙이 없습니다')
    track_picker(panel).click()
    options = page.get_by_role('listbox', name='트랙').get_by_role('option')
    check([o.inner_text().strip() for o in options.all()] == ['음악', 'sfx', 'A1'], f'오디오 트랙만 보여야 합니다: {options.all_inner_texts()}')
    page.keyboard.press('Escape')
    choose(page, panel, 'A1')
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'A1', '속성창에서 소리 트랙 고르기')
    page.locator('.tl-lane[data-track="A1"] [data-clip="a_hit"]').wait_for()
    shot(page, ctx, 'sound-row')


def menu(env, page, ctx):
    target = stage(env, ctx, '요소 우클릭 메뉴')
    opened(env, page, target)
    found, items = right_click(page, sound(page, 'a_hit'), '소리')
    check(items == [('위 트랙으로', False), ('아래 트랙으로', False), ('지우기', False)], f'소리 메뉴 항목이 다릅니다: {items}')
    check_inside_window(page, found, '소리 메뉴')
    shot(page, ctx, 'sound')
    found.get_by_role('menuitem', name='아래 트랙으로').click()
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'A1', '메뉴로 아래 트랙')
    settle(page)
    _, items = right_click(page, sound(page, 'a_hit'), '소리')
    check(items == [('위 트랙으로', False), ('지우기', False)], f'맨 아래 줄 소리 메뉴에 아래 트랙이 있습니다: {items}')
    page.keyboard.press('Escape')

    found, items = right_click(page, cut_body(page, 'c_a'), '컷')
    check(items == [('위 트랙으로', False), ('지우기', False)], f'컷 메뉴 항목이 다릅니다: {items}')
    page.keyboard.press('Escape')

    found, items = right_click(page, page.locator('[data-slate="sl_1"]'), '슬레이트')
    check(items == [('지우기', False)], f'슬레이트 메뉴 항목이 다릅니다: {items}')
    found.get_by_role('menuitem', name='지우기').click()
    until(env, page, target, lambda d: d['slates'] == [], '메뉴로 슬레이트 지우기')
    settle(page)

    found, items = right_click(page, page.locator('.clip.cue[data-cue="t_en"]'), '자막')
    check(items == [('지우기', False)], f'자막 메뉴 항목이 다릅니다: {items}')
    found.get_by_role('menuitem', name='지우기').click()
    until(env, page, target, lambda d: d['texts']['EN'] == [], '메뉴로 자막 지우기')
    settle(page)

    page.locator('.tl-head[data-lang="KO"]').click(button='right')
    page.wait_for_timeout(300)
    check(page.get_by_role('menu').count() == 0, f'자막 트랙 머리 우클릭에 메뉴가 뜹니다: {page.get_by_role("menu").all_inner_texts()}')

    found, items = right_click(page, sound(page, 'a_hit'), '소리')
    found.get_by_role('menuitem', name='지우기').click()
    until(env, page, target, lambda d: [c['id'] for c in d['audio']['clips']] == ['a_music'], '메뉴로 소리 지우기')
    page.keyboard.press('Control+z')
    until(env, page, target, lambda d: len(d['audio']['clips']) == 2, '되돌리기')
    settle(page)
    right_click(page, sound(page, 'a_hit'), '소리')


def focus_14(env, page, ctx):
    target = stage(env, ctx, '누른 뒤 초점')
    opened(env, page, target)
    clip = sound(page, 'a_hit')
    clip.focus()
    page.keyboard.press('Shift+F10')
    found, items = entries(page, '소리')
    check(found.get_by_role('menuitem').first.evaluate(FOCUSED_JS), '메뉴의 첫 초점이 첫 항목이 아닙니다')
    page.keyboard.press('Escape')
    focused(page, '[data-clip="a_hit"]', '메뉴 Esc 뒤')
    page.keyboard.press('ContextMenu')
    entries(page, '소리')
    page.keyboard.press('Enter')
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'music', '키보드 메뉴 실행')
    focused(page, '[data-clip="a_hit"]', '메뉴로 옮긴 뒤')
    settle(page)
    cut_body(page, 'c_a').focus()
    page.keyboard.press('Shift+F10')
    entries(page, '컷')
    page.keyboard.press('Escape')
    focused(page, '[data-cut="c_a"] .clip-body', '컷 메뉴 Esc 뒤')
    page.keyboard.press('Shift+F10')
    found, _ = entries(page, '컷')
    found.get_by_role('menuitem', name='지우기').click()
    until(env, page, target, lambda d: all(c['id'] != 'c_a' for c in d['cuts']), '메뉴로 컷 지우기')
    page.wait_for_function('() => document.activeElement?.closest(".tl-lane")', timeout=4000)
    settle(page)

    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    picker = track_picker(panel)
    picker.click()
    focused(page, '[role=option][aria-selected=true]', '트랙 고르기를 연 뒤')
    page.keyboard.press('Escape')
    check(picker.evaluate(FOCUSED_JS), '고르기를 Esc로 닫은 뒤 초점이 단추에 없습니다')
    choose(page, panel, 'A1')
    until(env, page, target, lambda d: one(d, 'clip', 'a_hit')['track'] == 'A1', '트랙 고르기')
    check(track_picker(panel).evaluate(FOCUSED_JS), '고른 뒤 초점이 고르기 단추에 없습니다')


def tab_15(env, page, ctx):
    target = stage(env, ctx, '탭과 Esc')
    opened(env, page, target)
    cut_body(page, 'c_a').click()
    panel = inspector(page, '고른 컷')
    picker = track_picker(panel)
    panel.get_by_role('button', name='원본 구간 복사').focus()
    page.keyboard.press('Tab')
    check(picker.evaluate(FOCUSED_JS), f'원본 구간 복사 다음 Tab이 트랙 고르기가 아닙니다: {page.evaluate("() => document.activeElement.outerHTML.slice(0, 100)")}')
    page.keyboard.press('Tab')
    check(page.evaluate('() => document.activeElement.getAttribute("aria-label")') == '시작 1프레임 빼기', '트랙 다음 Tab이 시작 칸이 아닙니다')
    base = version(env, target)
    picker.focus()
    page.keyboard.press('ArrowDown')
    page.get_by_role('listbox', name='트랙').wait_for()
    page.keyboard.press('Delete')
    page.keyboard.press('Alt+ArrowUp')
    page.keyboard.press('Escape')
    check(page.get_by_role('listbox').count() == 0 and panel.count() == 1, 'Esc가 목록만 닫지 않았습니다')
    page.wait_for_timeout(500)
    check(version(env, target) == base, '열린 목록의 키가 타임라인을 바꿨습니다')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Tab')
    check(page.get_by_role('listbox').count() == 0, 'Tab이 목록을 닫지 않습니다')
    sound(page, 'a_hit').click()
    sound(page, 'a_hit').focus()
    page.keyboard.press('Shift+F10')
    entries(page, '소리')
    page.keyboard.press('Escape')
    check(page.get_by_role('menu').count() == 0 and inspector(page, '고른 소리').count() == 1, '메뉴의 Esc가 선택까지 풀었습니다')
    page.keyboard.press('Tab')
    check(not page.evaluate('() => Boolean(document.activeElement.closest(".edge"))'), '손잡이가 초점을 받습니다')


def narrow_16(env, page, ctx):
    long_track = LONG_FILE
    target = stage(env, ctx, '좁은 폭 긴 이름', extra=[
        {'op': 'audio.set_track', 'args': {'track': long_track, 'kind': 'sfx'}},
        {'op': 'audio.update_clip', 'target_id': 'a_hit', 'args': {'track': long_track}},
    ])
    open_editor(env, page, target)
    fits = '() => document.documentElement.scrollWidth <= innerWidth'
    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    panel.wait_for()
    check(track_picker(panel).count() == 1, '좁은 폭의 소리 속성창에 트랙 행이 없습니다')
    row = track_picker(panel).bounding_box()
    box = panel.bounding_box()
    check(row['x'] >= box['x'] and row['x'] + row['width'] <= box['x'] + box['width'] + 1, f'트랙 고르기가 속성창을 넘칩니다: {row} / {box}')
    check(row['height'] <= 40, f'긴 트랙 이름이 고르기를 두 줄로 만듭니다: {row}')
    check(page.evaluate(fits), '소리 속성창에서 가로 넘침')
    track_picker(panel).click()
    listbox = page.get_by_role('listbox', name='트랙')
    check_inside_window(page, listbox, '긴 이름 트랙 목록')
    shot(page, ctx, 'track-list')
    page.keyboard.press('Escape')
    found, _ = right_click(page, sound(page, 'a_hit'), '소리')
    check_inside_window(page, found, '좁은 폭 소리 메뉴')
    page.keyboard.press('Escape')
    cut_body(page, 'c_a').click()
    panel = inspector(page, '고른 컷')
    panel.wait_for()
    for name in ('시작', '끝'):
        field = panel.get_by_label(name, exact=True)
        check(field.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), f'좁은 폭에서 {name} 값이 잘립니다')
    check(page.evaluate(fits), '컷 속성창에서 가로 넘침')
    page.locator('.tl').evaluate('el => { el.scrollTop = 0; }')
    track_picker(panel).scroll_into_view_if_needed()


def error_17(env, page, ctx):
    target = stage(env, ctx, '트랙 이동 저장 실패')
    opened(env, page, target)
    page.route('**/batch', json_route(500, {'error': 'probe'}))
    toast = page.locator('.toast', has_text='저장하지 못해 되돌렸어요')

    def undone(selector, what):
        toast.wait_for()
        page.locator(selector).wait_for()
        check(page.locator('.clip-ghost, .tl-newrow').count() == 0, f'{what}: 실패 뒤 끌기 흔적이 남았습니다')
        page.get_by_role('button', name='닫기').click()
        toast.wait_for(state='detached')

    start = grip(sound(page, 'a_hit'))
    hold(page, start, (start[0], middle(lane(page, 'A1'))))
    release(page)
    undone('.tl-lane[data-track="sfx"] [data-clip="a_hit"]', '다른 트랙으로 끌기')
    start = grip(sound(page, 'a_hit'))
    hold(page, start, (start[0], middle(lane(page, 'A1')) + lane(page, 'A1').bounding_box()['height']))
    release(page)
    undone('.tl-lane[data-track="sfx"] [data-clip="a_hit"]', '새 트랙 놓기')
    check(lane(page, 'A2').count() == 0, '실패한 새 트랙 줄이 남았습니다')
    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    choose(page, panel, 'A1')
    toast.wait_for()
    page.wait_for_function('() => document.querySelector(\'[data-clip="a_hit"]\').closest(".tl-lane").dataset.track === "sfx"')
    check(track_picker(panel).inner_text().strip() == 'sfx', '실패 뒤 고르기가 원래 트랙으로 돌아오지 않습니다')
    page.unroute('**/batch')


def resize_18(env, page, ctx):
    target = stage(env, ctx, '창 크기 바꾸기')
    opened(env, page, target)
    sound(page, 'a_hit').click()
    panel = inspector(page, '고른 소리')
    track_picker(panel).click()
    page.get_by_role('listbox', name='트랙').wait_for()
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(300)
    check(page.get_by_role('listbox').count() == 0, '폭을 바꿔도 트랙 목록이 남습니다')
    check(panel.count() == 1 and track_picker(panel).inner_text().strip() == 'sfx', '폭을 바꾸자 선택이 풀렸습니다')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 가로 넘침')
    right_click(page, sound(page, 'a_hit'), '소리')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(300)
    check(page.get_by_role('menu').count() == 0, '폭을 바꿔도 메뉴가 남습니다')
    check(panel.count() == 1, '넓은 폭으로 돌아오며 선택이 풀렸습니다')


STATES = [
    ('ortho-audio-track', audio_track, [1440], EMPTY_CELL),
    ('ortho-audio-newtrack', audio_newtrack, [1440], EMPTY_CELL),
    ('ortho-audio-trim-slip', audio_trim_slip, [1440], EMPTY_CELL),
    ('ortho-slate-cell', slate_cell, [1440], EMPTY_CELL),
    ('ortho-keys-track', keys_track, [1440], EMPTY_CELL),
    ('ortho-follow', follow, [1440], EMPTY_CELL),
    ('ortho-inspector', inspect, [1440], EMPTY_CELL),
    ('ortho-menu', menu, [1440], EMPTY_CELL + OPEN_MENU),
    ('ortho-focus-14', focus_14, [1440], EMPTY_CELL),
    ('ortho-tab-15', tab_15, [1440], EMPTY_CELL),
    ('ortho-narrow-16', narrow_16, [360], EMPTY_CELL),
    ('ortho-error-17', error_17, [1440], EMPTY_CELL + SAVE_FAILED),
    ('ortho-resize-18', resize_18, [1440], EMPTY_CELL),
]
