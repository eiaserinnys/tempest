import time

from probe_editor import doc, open_editor, project
from probe_support import check

EFFECT_OPS = [
    {'op': 'cut.set_layout', 'target_id': 'c_fx', 'args': {'layout': {'preset': 'full', 'bg': {'kind': 'none'}, 'panels': [{'rect': [0, 0, 1920, 1080], 'crop': {'cx': 0.5, 'cy': 0.5, 'h': 1}}]}}},
    {'op': 'cut.set_motion', 'target_id': 'c_fx', 'args': {'scale': 1.4, 'pos': [0.3, 0.6]}},
    {'op': 'cut.set_opacity', 'target_id': 'c_fx', 'args': {'opacity': 0.7}},
    {'op': 'cut.set_dissolve', 'target_id': 'c_fx', 'args': {'dissolve_in': 12, 'dissolve_out': 18}},
]
EFFECT_KEYS = ['layout', 'motion', 'opacity', 'dissolve_in', 'dissolve_out']


def seed(env, ctx, name, grid):
    lib = env.library()
    target = project(env, ctx, name, grid=grid)
    scene = lib['scenes'][1]['id']
    first = {'op': 'cut.add_from_scene', 'args': {'id': 'c_fx', 'scene_id': scene, **({'slot': {'from_marker': 0, 'to_marker': 4}} if grid else {'seq_in': 0})}}
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'fx-{time.time_ns()}', 'ops': [first, *EFFECT_OPS]})
    return target


def effects(cut):
    return {key: cut[key] for key in EFFECT_KEYS}


def only_cut(env, target, before, what):
    cuts = doc(env, target)['cuts']
    check([cut['id'] for cut in cuts] == ['c_fx'], f'{what} 뒤 컷 id가 바뀌었습니다: {[cut["id"] for cut in cuts]}')
    check(effects(cuts[0]) == effects(before), f'{what} 뒤 효과 칸이 달라졌습니다: {effects(cuts[0])} / 원래 {effects(before)}')
    check(cuts[0]['dissolve_in'] == 12 and cuts[0]['dissolve_out'] == 18 and cuts[0]['motion']['scale'] == 1.4, f'{what} 뒤 디졸브나 모션이 초기화됐습니다')
    return cuts[0]


def drag(page, start, dx, dy=0):
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(start[0] + dx / 2, start[1] + dy / 2, steps=6)
    page.mouse.move(start[0] + dx, start[1] + dy, steps=6)
    page.mouse.up()


def center(locator):
    box = locator.bounding_box()
    return box['x'] + box['width'] / 2, box['y'] + box['height'] / 2


def keeps_effects(env, page, ctx):
    free = seed(env, ctx, '효과 있는 컷 끌기', grid=False)
    open_editor(env, page, free)
    before = doc(env, free)['cuts'][0]
    check(before['dissolve_in'] == 12, f'시험 자료에 디졸브가 없습니다: {before}')
    body = page.locator('[data-cut="c_fx"] .clip-body')
    drag(page, center(body), 160)
    page.wait_for_function('() => document.querySelector("[data-cut=c_fx] .clip-body").dataset.start !== "0"')
    moved = only_cut(env, free, before, '끌어 옮기기')
    check(moved['seq_in'] > 0 and moved['seq_out'] - moved['seq_in'] == before['seq_out'] - before['seq_in'], f'컷이 길이를 지킨 채 옮겨지지 않았습니다: {moved}')
    page.locator('[data-cut="c_fx"] .clip-body').click()
    page.locator('[data-cut="c_fx"] .edge.out').wait_for()
    edge = center(page.locator('[data-cut="c_fx"] .edge.out'))
    drag(page, edge, -40)
    page.wait_for_timeout(600)
    trimmed = only_cut(env, free, before, '끝 다듬기')
    check(trimmed['seq_out'] < moved['seq_out'] and trimmed['seq_in'] == moved['seq_in'], f'끝 다듬기가 반영되지 않았습니다: {trimmed}')

    grid = seed(env, ctx, '효과 있는 컷 칸 옮기기', grid=True)
    open_editor(env, page, grid)
    before = doc(env, grid)['cuts'][0]
    check(before['slot'] == {'from_marker': 0, 'to_marker': 4}, f'칸에 붙은 시험 컷이 아닙니다: {before}')
    body = page.locator('[data-cut="c_fx"] .clip-body')
    target = page.locator('[data-slot="4-8"]')
    drag(page, center(body), center(target)[0] - center(body)[0])
    page.wait_for_function('() => document.querySelector("[data-cut=c_fx] .clip-body").dataset.start !== "0"')
    moved = only_cut(env, grid, before, '칸 옮기기')
    check(moved['slot'] == {'from_marker': 4, 'to_marker': 8}, f'컷이 빈 칸에 붙지 않았습니다: {moved["slot"]}')
    page.locator('[data-cut="c_fx"] .clip-body').click()
    page.locator('[data-cut="c_fx"] .edge.in').wait_for()
    beat = (page.locator('[data-cut="c_fx"]').bounding_box()['width']) / 4
    drag(page, center(page.locator('[data-cut="c_fx"] .edge.in')), beat)
    page.wait_for_timeout(600)
    trimmed = only_cut(env, grid, before, '칸 다듬기')
    check(trimmed['slot'] == {'from_marker': 5, 'to_marker': 8}, f'칸 다듬기가 칸을 지키지 않았습니다: {trimmed["slot"]}')


STATES = [('cut-move-keeps-effects', keeps_effects, [1440], ())]
