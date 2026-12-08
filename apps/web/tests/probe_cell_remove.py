from probe_cells import FOCUS_JS, STACKED, box_of, build, menu_item, pick_cell, right_click, wait_doc
from probe_drag import shot
from probe_editor import doc
from probe_strip_scroll import open_zoomed
from probe_support import check

CELLS = [('k_prev', 2, 0, 90), ('k_gone', 2, 900, 990), ('k_next', 2, 1500, 1590)]
CUTS = [('c_a', 1, 0, 150, None), ('c_b', 1, 840, 990, None), ('c_c', 1, 1500, 1650, None), ('c_d', 1, 2400, 2550, None)]
VIEW_JS = '() => ({ scroll: document.querySelector(".tl").scrollLeft, playhead: document.querySelector(".tl-playhead").getBoundingClientRect().x })'
SETTLE_JS = '() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 100))))'
PARK_JS = '''() => { const tl = document.querySelector(".tl"); const gone = document.querySelector('[data-cell="k_gone"]').getBoundingClientRect(); tl.scrollLeft += gone.right - tl.getBoundingClientRect().left - tl.clientWidth + 12; }'''
HIDDEN_JS = '''() => { const tl = document.querySelector(".tl"); return document.querySelector('[data-cell="k_next"]').getBoundingClientRect().left > tl.getBoundingClientRect().left + tl.clientWidth; }'''


def stays(page, before, what):
    page.evaluate(SETTLE_JS)
    now = page.evaluate(VIEW_JS)
    check(all(abs(now[key] - before[key]) <= 1 for key in before), f'{what}: 트랙 스크롤 {before["scroll"]} → {now["scroll"]}px, 플레이헤드 {before["playhead"]} → {now["playhead"]}px')


def gone(env, page, target, what):
    wait_doc(env, page, target, lambda d: 'k_gone' not in [c['id'] for c in d['cells']], what)
    box_of(page, 'k_gone').wait_for(state='detached')


def keeps_view(env, page, ctx):
    target = build(env, ctx, page, '칸 지워도 제자리', cells=CELLS, cuts=CUTS)
    open_zoomed(env, page, target)
    page.evaluate(PARK_JS)
    page.evaluate(SETTLE_JS)
    ruler = page.locator('.tl-ruler').bounding_box()
    cell = box_of(page, 'k_gone').bounding_box()
    page.mouse.click(cell['x'] - 60, ruler['y'] + ruler['height'] / 2)
    pick_cell(page, 'k_gone')
    check(page.evaluate(HIDDEN_JS), '다음 칸이 보이는 영역 밖에 있지 않습니다')
    before = page.evaluate(VIEW_JS)
    check(before['scroll'] > 0, f'트랙이 가로로 스크롤되지 않았습니다: {before}')
    shot(page, ctx, 'before')

    page.keyboard.press('Delete')
    gone(env, page, target, 'Delete 키로 칸 지우기')
    stays(page, before, 'Delete 키로 지운 뒤')
    check(page.evaluate(FOCUS_JS)['owner'] == 'k_next', f'초점이 이웃 칸으로 가지 않았습니다: {page.evaluate(FOCUS_JS)}')
    shot(page, ctx, 'removed')

    page.keyboard.press('Control+z')
    wait_doc(env, page, target, lambda d: ('k_gone', 900, 990) in [(c['id'], c['seq_in'], c['seq_out']) for c in d['cells']], '칸 지우기 되돌리기')
    box_of(page, 'k_gone').wait_for()
    stays(page, before, '되돌린 뒤')

    at = box_of(page, 'k_gone').bounding_box()
    right_click(page, at['x'] + 4, at['y'] + 4)
    menu_item(page, '칸', '칸 지우기').click()
    gone(env, page, target, '메뉴로 칸 지우기')
    stays(page, before, '메뉴로 지운 뒤')

    page.reload()
    page.locator('.tl-canvas').wait_for()
    box_of(page, 'k_next').wait_for()
    check(box_of(page, 'k_gone').count() == 0, '새로고침 뒤 지운 칸이 남아 있습니다')
    kept = sorted(c['id'] for c in doc(env, target)['cuts'])
    check(kept == [cut[0] for cut in CUTS] and page.locator('.clip.cut').count() == len(CUTS), f'새로고침 뒤 컷이 사라졌습니다: {kept}')


STATES = [('cell-remove-keeps-view', keeps_view, [1440], STACKED)]
