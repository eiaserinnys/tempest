import json
import time

from probe_cut_move import center, drag
from probe_editor import doc, open_editor, project
from probe_support import check, json_route

SHORT_TEXT = '원본이 칸보다 짧아요'
HEADS = '.tl-head[data-kind]'


def build(env, ctx, name, grid, cuts):
    lib = env.library()
    target = project(env, ctx, name, grid=grid)
    ops = []
    for cut_id, scene, track, where in cuts:
        place = {'slot': {'from_marker': where[0], 'to_marker': where[1]}} if isinstance(where, tuple) else {'seq_in': where}
        ops.append({'op': 'cut.add_from_scene', 'args': {'id': cut_id, 'scene_id': lib['scenes'][scene]['id'], **place}})
        if track != 1:
            ops.append({'op': 'cut.move', 'target_id': cut_id, 'args': {'track': track}})
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'drag-{time.time_ns()}', 'ops': ops})
    return target


def shot(page, ctx, what):
    page.screenshot(path=str(ctx['out'] / f"{ctx['name']}-{what}-{ctx['width']}.png"))


def version(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']


def cut_of(env, target, cut_id):
    return next(c for c in doc(env, target)['cuts'] if c['id'] == cut_id)


def wait_for_cut(env, page, target, cut_id, ok, what):
    for _ in range(40):
        if ok(cut_of(env, target, cut_id)):
            return cut_of(env, target, cut_id)
        page.wait_for_timeout(150)
    raise AssertionError(f'{what}: 저장 문서가 바뀌지 않았습니다: {cut_of(env, target, cut_id)}')


def lane_y(page, track):
    box = page.locator(f'.tl-lane[data-track="V{track}"]').bounding_box()
    return box['y'] + box['height'] / 2


def ruler_y(page):
    box = page.locator('.tl-ruler').bounding_box()
    return box['y'] + box['height'] / 2


def per_frame(page, cut):
    return page.locator(f'[data-cut="{cut["id"]}"]').bounding_box()['width'] / (cut['seq_out'] - cut['seq_in'])


def body_center(page, cut_id):
    return center(page.locator(f'[data-cut="{cut_id}"] .clip-body'))


def hold(page, start, to, shift=False, mod=None):
    page.mouse.move(*start)
    if shift:
        page.keyboard.down('Shift')
    if mod:
        page.keyboard.down(mod)
    page.mouse.down()
    page.mouse.move((start[0] + to[0]) / 2, (start[1] + to[1]) / 2, steps=6)
    page.mouse.move(*to, steps=6)


def release(page, shift=False, mod=None):
    page.mouse.up()
    if shift:
        page.keyboard.up('Shift')
    if mod:
        page.keyboard.up(mod)


def move_to(page, cut_id, dx=0, track=None, shift=False):
    start = body_center(page, cut_id)
    hold(page, start, (start[0] + dx, lane_y(page, track) if track else start[1]), shift)
    release(page, shift)


def free_pair(env, ctx, name):
    return build(env, ctx, name, False, [('c_a', 1, 1, 60), ('c_b', 0, 2, 900)])


def same_track(env, page, ctx):
    target = build(env, ctx, '같은 트랙 끌기', False, [('c_a', 1, 1, 60), ('c_b', 0, 1, 1200)])
    open_editor(env, page, target)
    check(page.locator(HEADS).count() == 1 and page.locator('.tl-head[data-kind="free"]').count() == 1, f'격자 없는 문서의 트랙 머리가 일반 트랙 하나가 아닙니다: {page.locator(HEADS).all_inner_texts()}')
    check('비트' not in ' '.join(page.locator(HEADS).all_inner_texts()), '격자 없는 문서의 트랙 머리에 「비트」 표시가 있습니다')
    before = cut_of(env, target, 'c_a')
    base = version(env, target)
    ppf = per_frame(page, before)
    move_to(page, 'c_a', 120)
    moved = wait_for_cut(env, page, target, 'c_a', lambda c: c['seq_in'] != before['seq_in'], '같은 트랙 끌기')
    check(abs(moved['seq_in'] - before['seq_in'] - 120 / ppf) <= 1, f'120px 끌기가 그 폭의 프레임이 아닙니다: {before["seq_in"]} -> {moved["seq_in"]}, 프레임당 {ppf}px')
    check(moved['track'] == 1 and moved['seq_out'] - moved['seq_in'] == before['seq_out'] - before['seq_in'], f'같은 트랙 끌기가 트랙이나 길이를 바꿨습니다: {moved}')
    check(version(env, target) == base + 1, f'끌기 한 번이 묶음 하나가 아닙니다: 판 {base} -> {version(env, target)}')


def other_track(env, page, ctx):
    target = free_pair(env, ctx, '다른 트랙으로 끌기')
    open_editor(env, page, target)
    before = cut_of(env, target, 'c_a')
    page.get_by_role('button', name='다음 컷').click()
    page.wait_for_function('(frame) => +document.querySelector(".pv-stage").dataset.frame === frame', arg=before['seq_in'])
    base = version(env, target)
    move_to(page, 'c_a', 0, track=2)
    moved = wait_for_cut(env, page, target, 'c_a', lambda c: c['track'] == 2, '다른 트랙으로 끌기')
    check(moved['seq_in'] == before['seq_in'], f'다른 트랙으로 끌자 시간이 바뀌었습니다: {before["seq_in"]} -> {moved["seq_in"]}')
    check(version(env, target) == base + 1, f'트랙 이동이 묶음 하나가 아닙니다: 판 {base} -> {version(env, target)}')
    page.locator('.tl-lane[data-track="V2"] [data-cut="c_a"]').wait_for()
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.item === "c_a"')


def new_track(env, page, ctx):
    target = free_pair(env, ctx, '새 트랙 띠')
    open_editor(env, page, target)
    heads = page.locator('.tl-head[data-kind]').count()
    check(page.locator('.tl-newtrack').count() == 0, '끌기 전에 「새 트랙」 띠가 보입니다')
    hold(page, body_center(page, 'c_a'), (body_center(page, 'c_a')[0], ruler_y(page)))
    strip = page.locator('.tl-newtrack')
    check(strip.count() == 1 and strip.is_visible() and strip.inner_text().strip() == '', '끄는 동안 「새 트랙」 띠가 보이지 않거나 띠 안에 글이 있습니다')
    check(page.locator('.ruler-head').inner_text().strip() == '새 트랙', f'끄는 동안 눈금자 머리 칸이 「새 트랙」이 아닙니다: {page.locator(".ruler-head").inner_text()}')
    check(page.locator('.tl-newtrack .clip-ghost').count() == 1, '새 트랙 띠에 놓일 자리 유령이 없습니다')
    shot(page, ctx, 'mid')
    release(page)
    moved = wait_for_cut(env, page, target, 'c_a', lambda c: c['track'] == 3, '새 트랙 띠에 놓기')
    check(moved['track'] == 3, f'새 트랙 번호가 최대+1이 아닙니다: {moved["track"]}')
    page.wait_for_function(f'() => document.querySelectorAll(".tl-head[data-kind]").length === {heads + 1}')
    check(page.locator('.tl-newtrack').count() == 0, '놓은 뒤에도 「새 트랙」 띠가 남아 있습니다')
    check(page.locator('.ruler-head').inner_text().strip() == '초', '놓은 뒤 눈금자 머리 칸이 「초」로 돌아오지 않았습니다')


def shift_drag(env, page, ctx):
    target = free_pair(env, ctx, 'Shift 끌기')
    open_editor(env, page, target)
    before = cut_of(env, target, 'c_a')
    move_to(page, 'c_a', 240, track=2, shift=True)
    moved = wait_for_cut(env, page, target, 'c_a', lambda c: c['track'] == 2, 'Shift 끌기')
    check(moved['seq_in'] == before['seq_in'], f'Shift로 끌었는데 시간이 바뀌었습니다: {before["seq_in"]} -> {moved["seq_in"]}')


def blocked(env, page, ctx):
    target = build(env, ctx, '겹치는 놓기', False, [('c_a', 1, 1, 60), ('c_b', 0, 1, 400)])
    open_editor(env, page, target)
    before = cut_of(env, target, 'c_a')
    other = cut_of(env, target, 'c_b')
    base = version(env, target)
    start = body_center(page, 'c_a')
    ppf = per_frame(page, before)
    hold(page, start, (start[0] + (other['seq_in'] + 5 - before['seq_in']) * ppf, start[1]))
    ghost = page.locator('.clip-ghost.blocked')
    check(ghost.count() == 1, '겹치는 자리인데 유령이 막힘 모양이 아닙니다')
    shot(page, ctx, 'mid')
    release(page)
    page.wait_for_timeout(600)
    check(page.locator('.clip-ghost').count() == 0, '놓은 뒤에도 유령이 남아 있습니다')
    check(version(env, target) == base and cut_of(env, target, 'c_a') == before, '막힌 놓기가 문서를 바꿨습니다')


def beat(env, page, ctx):
    target = build(env, ctx, '비트 트랙 놓기', True, [('c_a', 1, 1, (0, 4)), ('c_x', 2, 2, 700)])
    open_editor(env, page, target)
    kinds = page.locator(HEADS).evaluate_all('(els) => els.map(el => [el.dataset.track, el.dataset.kind, el.textContent])')
    check(kinds == [['V2', 'free', 'V2'], ['V1', 'beat', 'V1비트']], f'트랙 머리 종류가 비트, 일반 순서가 아닙니다: {kinds}')
    slot = page.locator('[data-slot="4-8"]')
    hold(page, body_center(page, 'c_x'), (center(slot)[0], lane_y(page, 1)))
    shot(page, ctx, 'mid')
    release(page)
    moved = wait_for_cut(env, page, target, 'c_x', lambda c: c['track'] == 1, '비트 트랙 빈 칸 놓기')
    check(moved['slot'] == {'from_marker': 4, 'to_marker': 8}, f'컷이 눈에 보이는 빈 칸에 붙지 않았습니다: {moved["slot"]}')
    page.wait_for_function('() => document.querySelectorAll(".tl-head[data-kind]").length === 1')


def short_source(env, page, ctx):
    length = env.dev.call('GET', f'/api/media/{env.library()["ready"]["id"]}')
    probe = length['probe']
    seconds = (json.loads(probe) if isinstance(probe, str) else probe)['duration']
    target = build(env, ctx, '짧은 원본', True, [('c_a', 1, 1, (0, 4)), ('c_x', 2, 2, 700)])
    version_now = version(env, target)
    ops = [{'op': 'cut.trim', 'target_id': 'c_x', 'args': {'src_in_t': {'num': int((seconds - 1) * 1000), 'den': 1000}, 'src_out_t': {'num': int(seconds * 1000), 'den': 1000}}}]
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version_now, 'batch_id': f'short-{time.time_ns()}', 'ops': ops})
    open_editor(env, page, target)
    before = cut_of(env, target, 'c_x')
    base = version(env, target)
    hold(page, body_center(page, 'c_x'), (center(page.locator('[data-slot="4-8"]'))[0], lane_y(page, 1)))
    check(page.locator('.clip-ghost.blocked').count() == 1, '원본이 짧은 놓기의 유령이 막힘 모양이 아닙니다')
    release(page)
    page.get_by_text(SHORT_TEXT).wait_for()
    check(version(env, target) == base and cut_of(env, target, 'c_x') == before, '짧은 원본 놓기가 문서를 바꿨습니다')


def worker(env, page, ctx):
    target = free_pair(env, ctx, '작업자 끌기')
    page.route('**/api/me', json_route(200, {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}))
    open_editor(env, page, target)
    before = doc(env, target)['cuts']
    base = version(env, target)
    start = body_center(page, 'c_a')
    hold(page, start, (start[0] + 160, lane_y(page, 2)))
    check(page.locator('.clip-ghost').count() == 0 and page.locator('.tl-newtrack').count() == 0, '작업자 창에서 끌 때 유령이나 새 트랙 띠가 보입니다')
    release(page)
    page.wait_for_timeout(600)
    check(version(env, target) == base and doc(env, target)['cuts'] == before, '작업자 창의 끌기가 문서를 바꿨습니다')


ACTIVE_CUT = '() => document.activeElement.closest("[data-cut]")?.dataset.cut ?? document.activeElement.tagName'
ACTIVE_IS_MOVED = '() => document.activeElement.closest("[data-cut]")?.dataset.cut === "c_a"'


def focus_after(env, page, ctx):
    target = free_pair(env, ctx, '끌고 난 뒤 초점')
    open_editor(env, page, target)
    move_to(page, 'c_a', 0, track=2)
    wait_for_cut(env, page, target, 'c_a', lambda c: c['track'] == 2, '초점 시험 끌기')
    page.wait_for_function('() => document.querySelector(".tl-lane[data-track=V2] [data-cut=c_a]")')
    page.wait_for_function(ACTIVE_IS_MOVED)
    check(page.evaluate(ACTIVE_CUT) == 'c_a', f'다른 트랙으로 옮긴 뒤 초점이 옮긴 컷에 없습니다: {page.evaluate(ACTIVE_CUT)}')


def keys(env, page, ctx):
    target = free_pair(env, ctx, '끌기 중 Esc')
    open_editor(env, page, target)
    before = cut_of(env, target, 'c_a')
    base = version(env, target)
    start = body_center(page, 'c_a')
    hold(page, start, (start[0] + 200, ruler_y(page)))
    check(page.locator('.tl-newtrack').is_visible(), '끄는 동안 띠가 보이지 않습니다')
    page.keyboard.press('Escape')
    page.wait_for_function('() => !document.querySelector(".tl-newtrack") && !document.querySelector(".clip-ghost")')
    release(page)
    page.wait_for_timeout(600)
    check(version(env, target) == base and cut_of(env, target, 'c_a') == before, 'Esc로 취소한 끌기가 문서를 바꿨습니다')
    page.locator('.tl-heads').scroll_into_view_if_needed()
    seen = []
    page.locator('[data-cut="c_b"] .clip-body').focus()
    for _ in range(6):
        page.keyboard.press('Tab')
        seen.append(page.evaluate('() => { const el = document.activeElement; const box = el.getBoundingClientRect(); return [el.closest(".tl-newtrack") !== null, box.width > 0 && box.height > 0]; }'))
    check(all(not inside and visible for inside, visible in seen), f'Tab이 띠 안이나 보이지 않는 요소에 들어갔습니다: {seen}')


def narrow(env, page, ctx):
    target = build(env, ctx, '좁은 폭 트랙 머리', True, [('c_a', 1, 1, (0, 4)), ('c_x', 2, 2, 700)])
    open_editor(env, page, target)
    head = page.locator('.tl-head[data-kind="beat"]')
    info = head.evaluate('(el) => ({text: el.textContent, clipped: [el, ...el.querySelectorAll("*")].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).textOverflow !== "ellipsis"), height: el.getBoundingClientRect().height, lane: document.querySelector(".tl-lane.v1").getBoundingClientRect().height})')
    check(info['text'] == 'V1비트' and not info['clipped'] and info['height'] <= info['lane'] + 1, f'좁은 폭에서 비트 트랙 머리가 잘리거나 줄 높이를 넘습니다: {info}')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 가로 넘침이 생깁니다')


def error(env, page, ctx):
    target = free_pair(env, ctx, '끌기 저장 실패')
    open_editor(env, page, target)
    before = doc(env, target)['cuts']
    page.route(f'**/api/projects/{target["id"]}/batch', json_route(500, {'error': 'probe'}))
    move_to(page, 'c_a', 0, track=2)
    page.locator('.toast').wait_for()
    check(doc(env, target)['cuts'] == before, '저장에 실패했는데 문서가 바뀌었습니다')
    check(page.locator('.tl-lane[data-track="V1"] [data-cut="c_a"]').count() == 1, '저장에 실패했는데 컷이 새 자리에 남았습니다')
    page.unroute(f'**/api/projects/{target["id"]}/batch')
    move_to(page, 'c_a', 0, track=2)
    wait_for_cut(env, page, target, 'c_a', lambda c: c['track'] == 2, '실패 뒤 다시 끌기')


def resize(env, page, ctx):
    target = free_pair(env, ctx, '끌기 창 크기')
    open_editor(env, page, target)
    move_to(page, 'c_a', 0, track=2)
    wait_for_cut(env, page, target, 'c_a', lambda c: c['track'] == 2, '넓은 폭 끌기')
    page.set_viewport_size({'width': 1100, 'height': 800})
    page.wait_for_timeout(300)
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '창을 줄이자 가로 넘침이 생깁니다')
    before = cut_of(env, target, 'c_a')
    move_to(page, 'c_a', 0, track=1)
    wait_for_cut(env, page, target, 'c_a', lambda c: c['track'] == 1, '좁은 폭 끌기')
    check(cut_of(env, target, 'c_a')['seq_in'] == before['seq_in'], '창을 줄인 뒤 끌기가 시간을 바꿨습니다')
    page.set_viewport_size({'width': ctx['width'], 'height': 900})
    page.wait_for_timeout(300)
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '창을 넓히자 가로 넘침이 생깁니다')


RULER_JS = '''() => {
  const head = document.querySelector('.ruler-head');
  const first = [...document.querySelector('.tl-head:not(.ruler-head)').children].find((n) => n.getBoundingClientRect().width > 0);
  const ticks = [...document.querySelectorAll('.tick-n')].map((n) => n.getBoundingClientRect()).filter((r) => r.right > 0 && r.left < innerWidth && r.width > 0);
  const text = document.createRange();
  text.selectNodeContents(head);
  return {head: head.textContent, clipped: head.scrollWidth > head.clientWidth + 1, ruler: document.querySelector('.tl-ruler').getBoundingClientRect().height,
          textLeft: text.getBoundingClientRect().left, iconLeft: first.getBoundingClientRect().left, ticks: ticks.length,
          covered: ticks.filter((r) => { const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !el || !el.classList.contains('tick-n'); }).length};
}'''


def holding(env, page, ctx, name, grid, cuts, route):
    target = build(env, ctx, name, grid, cuts)
    open_editor(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    ruler = page.locator('.tl-ruler').bounding_box()['height']
    route(page)
    info = page.evaluate(RULER_JS)
    check(info['head'] == '새 트랙' and not info['clipped'], f'끄는 동안 눈금자 머리 칸이 「새 트랙」이 아니거나 잘립니다: {info}')
    check(info['ticks'] > 0 and info['covered'] == 0, f'끄는 동안 눈금 숫자가 가려집니다: {info}')
    check(info['ruler'] == ruler, f'끄는 동안 눈금자 높이가 바뀝니다: {ruler} -> {info["ruler"]}')
    check(abs(info['textLeft'] - info['iconLeft']) <= 1, f'머리 칸 글 시작선이 트랙 머리 아이콘과 다릅니다: {info}')


def hold_same(env, page, ctx):
    def route(page):
        start = body_center(page, 'c_a')
        view = page.locator('.tl').bounding_box()
        hold(page, start, (min(start[0] + 160, view['x'] + view['width'] - 48), start[1]))
    holding(env, page, ctx, '같은 트랙 끌기 눈금자', False, [('c_a', 1, 1, 60), ('c_b', 0, 1, 400)], route)


def hold_band(env, page, ctx):
    def route(page):
        start = body_center(page, 'c_a')
        hold(page, start, (start[0] + 60, ruler_y(page)))
    holding(env, page, ctx, '새 트랙 띠 눈금자', False, [('c_a', 1, 1, 60), ('c_b', 0, 1, 400)], route)


def hold_beat(env, page, ctx):
    def route(page):
        slot = page.locator('[data-slot="4-8"]')
        slot.scroll_into_view_if_needed()
        hold(page, body_center(page, 'c_a'), (center(slot)[0], lane_y(page, 1)))
    holding(env, page, ctx, '비트 칸 끌기 눈금자', True, [('c_a', 1, 1, (0, 4)), ('c_x', 2, 2, 700)], route)


LIFTED = ({'rule': 'contrast', 'selector': '.clip.lifted, .clip.lifted *', 'why': '끄는 동안 원래 자리를 흐리게 둔 컷 글자'},)

STATES = [
    ('drag-same-track', same_track, [1440, 1100], ()), ('drag-other-track', other_track, [1440, 1100], ()), ('drag-new-track', new_track, [1440], ()),
    ('drag-shift', shift_drag, [1440], ()), ('drag-blocked', blocked, [1440], ()), ('drag-beat', beat, [1440], ()),
    ('drag-short', short_source, [1440], ('toast',)), ('drag-worker', worker, [1440], ()), ('drag-focus', focus_after, [1440], ()),
    ('drag-keys', keys, [1440], ()), ('drag-narrow', narrow, [360], ()), ('drag-error', error, [1440], ('failed', 'toast')), ('drag-resize', resize, [1440], ()),
    ('drag-hold-same', hold_same, [1440, 360], ('lifted',)), ('drag-hold-band', hold_band, [1440, 360], ('lifted',)), ('drag-hold-beat', hold_beat, [1440, 360], ('lifted',)),
]
