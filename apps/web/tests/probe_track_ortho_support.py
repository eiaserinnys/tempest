import time
from fractions import Fraction

from probe_cut_move import center
from probe_drag import hold, release
from probe_editor import doc, open_editor, project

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


def bound_cut(env):
    return {'op': 'cut.add_from_scene', 'args': {'id': 'c_bound', 'scene_id': env.library()['scenes'][0]['id'], 'cell_id': 'k_1'}}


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


def choose(page, panel, name):
    track_picker(panel).click()
    page.get_by_role('listbox', name='트랙').get_by_role('option', name=name, exact=True).click()
