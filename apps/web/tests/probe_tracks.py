import time

from probe_editor import doc, open_editor, project, settle
from probe_support import LONG_FILE, check, check_inside_window, json_route

WORKER = {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}
FOCUSED_JS = 'el => el === document.activeElement'
HEADS_JS = '() => [...document.querySelectorAll(".tl-heads .tl-head[data-track]")].map((el) => el.dataset.track)'
ROWS_JS = '''() => { const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; };
  return {heads: [...document.querySelectorAll('.tl-heads .tl-head')].slice(1).map(box), lanes: [...document.querySelectorAll('.tl-canvas > .tl-lane')].map(box),
          page: document.documentElement.scrollWidth - innerWidth,
          headsOver: [...document.querySelectorAll('.tl-heads .tl-head')].map((el) => el.scrollWidth - el.clientWidth).filter((over) => over > 0)}; }'''
HEAD_FIT_JS = '''() => [...document.querySelectorAll('.tl-heads .tl-head')].map((head) => {
  const box = head.getBoundingClientRect(), name = head.querySelector(':scope > .ell'), icon = head.querySelector(':scope > svg');
  const parts = [...head.querySelectorAll('*')].filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect());
  return {head: head.dataset.track || head.dataset.lang || 'ruler',
          spill: Math.max(0, ...parts.map((r) => Math.max(box.top - r.top, r.bottom - box.bottom, box.left - r.left, r.right - box.right))),
          cut: name && /^V[0-9]+$/.test(name.textContent) ? name.scrollWidth - name.clientWidth : 0,
          icon: icon ? icon.getClientRects().length > 0 : null}; })'''
OPEN_MENU = ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 트랙 메뉴가 뒤 화면을 덮는 것은 의도한 겹침'},
             {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 메뉴의 그림자가 덮은 뒤 화면 글자'},
             {'rule': 'contrast', 'selector': '.menu-item[aria-disabled="true"]', 'why': '지금 누를 수 없는 항목의 흐린 글자'})
SAVE_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '저장 실패 안내를 보이려고 일부러 만든 500 응답'},
               {'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 아래 판을 덮는 것은 의도한 겹침'},
               {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})


def batch(env, target, ops):
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'tracks-{time.time_ns()}', 'ops': ops})


def stacked(env, ctx, name):
    scenes = env.library()['scenes']
    target = project(env, ctx, name, grid=False)
    batch(env, target, [{'op': 'cut.add_from_scene', 'args': {'id': 'c_low', 'scene_id': scenes[0]['id'], 'seq_in': 0}},
                        {'op': 'cut.add', 'args': {'id': 'c_high', 'media': scenes[1]['media'], 'scene': scenes[1]['id'], 'src_in_t': scenes[1]['in_t'], 'src_out_t': scenes[1]['out_t'], 'seq_in': 0, 'track': 2}}])
    return target


def head(page, track):
    return page.locator(f'.tl-heads .tl-head[data-track="{track}"]')


def menu(page, name):
    return page.get_by_role('menu', name=name)


def right_click(page, track, name):
    head(page, track).click(button='right', position={'x': 20, 'y': 12})
    found = menu(page, name)
    found.wait_for(timeout=3000)
    check(page.get_by_role('menu').count() == 1, f'{name}: 메뉴가 하나가 아닙니다({page.get_by_role("menu").count()})')
    check_inside_window(page, found, name)
    return found


def items(found):
    return [(item.inner_text().strip(), item.get_attribute('aria-disabled') == 'true') for item in found.get_by_role('menuitem').all()]


def pick(found, label):
    found.get_by_role('menuitem', name=label).click()


def remove_dialog(page, track, name):
    found = right_click(page, track, name)
    check(items(found)[-1] == ('트랙 삭제', False), f'{name}: 마지막 항목이 트랙 삭제가 아닙니다: {items(found)}')
    pick(found, '트랙 삭제')
    dialog = page.get_by_role('dialog', name='트랙 삭제')
    dialog.wait_for(timeout=3000)
    return dialog


def focused_text(page):
    return page.evaluate('() => document.activeElement?.textContent?.trim()')


def heads_become(page, expected, what):
    try:
        page.wait_for_function(f'(want) => JSON.stringify(({HEADS_JS})()) === want', arg=str(expected).replace("'", '"').replace(' ', ''), timeout=5000)
    except Exception:
        raise AssertionError(f'{what}: 트랙 머리가 {expected}가 아닙니다: {page.evaluate(HEADS_JS)}')


def focus_on(page, track, what):
    try:
        page.wait_for_function('(track) => document.activeElement?.matches(".tl-head") && document.activeElement.dataset.track === track', arg=track, timeout=5000)
    except Exception:
        active = page.evaluate('() => document.activeElement?.outerHTML.slice(0, 120)')
        raise AssertionError(f'{what}: 초점이 {track} 머리가 아닙니다: {active}')


def check_rows(page, what):
    page.wait_for_timeout(100)
    rows = page.evaluate(ROWS_JS)
    check(rows['heads'] == rows['lanes'], f'{what}: 트랙 머리와 줄의 높이가 어긋납니다: {rows["heads"]} / {rows["lanes"]}')
    check(rows['page'] <= 0 and not rows['headsOver'], f'{what}: 가로 넘침이 있습니다: {rows}')


def cut_tracks(env, target):
    return {cut['id']: cut['track'] for cut in doc(env, target)['cuts']}


def top_label(page):
    return page.locator('.pv .transport .meta').inner_text().strip()


def video(env, page, ctx):
    target = stacked(env, ctx, '비디오 트랙')
    open_editor(env, page, target)
    heads_become(page, ['V2', 'V1', 'music'], '처음')
    page.wait_for_function('() => document.querySelector(".pv .transport .meta").textContent.length > 0')
    upper = top_label(page)
    found = right_click(page, 'V1', 'V1 트랙 메뉴')
    check(items(found) == [('비디오 트랙 추가', False), ('위로 옮기기', False), ('아래로 옮기기', True), ('트랙 삭제', False)], f'V1 메뉴 항목이 다릅니다: {items(found)}')
    found.get_by_role('menuitem', name='아래로 옮기기').click(force=True)
    check(found.count() == 1 and cut_tracks(env, target) == {'c_low': 1, 'c_high': 2}, '비활성 항목이 동작합니다')
    page.keyboard.press('Escape')
    focus_on(page, 'V1', 'Esc 뒤')
    found = right_click(page, 'V2', 'V2 트랙 메뉴')
    check(items(found) == [('비디오 트랙 추가', False), ('위로 옮기기', True), ('아래로 옮기기', False), ('트랙 삭제', False)], f'V2 메뉴 항목이 다릅니다: {items(found)}')
    page.keyboard.press('Escape')

    pick(right_click(page, 'V1', 'V1 트랙 메뉴'), '위로 옮기기')
    focus_on(page, 'V2', 'V1을 올린 뒤')
    settle(page)
    check(cut_tracks(env, target) == {'c_low': 2, 'c_high': 1}, f'위로 옮기기가 저장되지 않았습니다: {cut_tracks(env, target)}')
    page.locator('.tl-lane[data-track="V2"] [data-cut="c_low"]').wait_for()
    check(top_label(page) != upper, f'미리보기 맨 위 컷이 바뀌지 않았습니다: {top_label(page)}')
    pick(right_click(page, 'V2', 'V2 트랙 메뉴'), '아래로 옮기기')
    focus_on(page, 'V1', 'V2를 내린 뒤')
    page.locator('.tl-lane[data-track="V1"] [data-cut="c_low"]').wait_for()
    settle(page)
    check(top_label(page) == upper and cut_tracks(env, target) == {'c_low': 1, 'c_high': 2}, '아래로 옮기기가 원래대로 되돌리지 않았습니다')

    pick(right_click(page, 'V1', 'V1 트랙 메뉴'), '비디오 트랙 추가')
    heads_become(page, ['V3', 'V2', 'V1', 'music'], '비디오 트랙 추가')
    focus_on(page, 'V1', '트랙 추가 뒤')
    settle(page)
    check(doc(env, target)['video_tracks'] == 3, f'트랙 수가 저장되지 않았습니다: {doc(env, target).get("video_tracks")}')
    open_editor(env, page, target)
    heads_become(page, ['V3', 'V2', 'V1', 'music'], '새로고침')
    head(page, 'V1').focus()
    page.keyboard.press('Control+z')
    heads_become(page, ['V2', 'V1', 'music'], '되돌리기')
    check(doc(env, target)['video_tracks'] == 2, f'되돌리기가 서버의 트랙 수를 되돌리지 않았습니다: {doc(env, target).get("video_tracks")}')
    page.keyboard.press('Control+Shift+z')
    heads_become(page, ['V3', 'V2', 'V1', 'music'], '다시 하기')
    check_rows(page, '비디오 트랙 셋')


def audio(env, page, ctx):
    target = project(env, ctx, '오디오 트랙', grid=False)
    open_editor(env, page, target)
    heads_become(page, ['V1', 'music'], '처음')
    check(doc(env, target)['audio']['tracks'] == {}, '시험 자료에 이미 소리 트랙이 있습니다')
    found = right_click(page, 'V1', 'V1 트랙 메뉴')
    check(items(found) == [('비디오 트랙 추가', False), ('위로 옮기기', True), ('아래로 옮기기', True), ('트랙 삭제', True)], f'비디오 트랙 하나 메뉴 항목이 다릅니다: {items(found)}')
    page.keyboard.press('Escape')
    found = right_click(page, 'music', '음악 트랙 메뉴')
    check(items(found) == [('오디오 트랙 추가', False), ('위로 옮기기', True), ('아래로 옮기기', True), ('트랙 삭제', True)], f'음악 메뉴 항목이 다릅니다: {items(found)}')
    pick(found, '오디오 트랙 추가')
    heads_become(page, ['V1', 'music', 'A1'], '오디오 트랙 추가')
    focus_on(page, 'music', '오디오 트랙 추가 뒤')
    found = right_click(page, 'A1', 'A1 트랙 메뉴')
    check(items(found) == [('오디오 트랙 추가', False), ('위로 옮기기', False), ('아래로 옮기기', True), ('트랙 삭제', False)], f'A1 메뉴 항목이 다릅니다: {items(found)}')
    pick(found, '위로 옮기기')
    heads_become(page, ['V1', 'A1', 'music'], '위로 옮기기')
    focus_on(page, 'A1', '올린 뒤')
    settle(page)
    check(doc(env, target)['audio']['order'] == ['A1', 'music'], f'순서가 저장되지 않았습니다: {doc(env, target)["audio"].get("order")}')
    open_editor(env, page, target)
    heads_become(page, ['V1', 'A1', 'music'], '새로고침')
    head(page, 'A1').focus()
    page.keyboard.press('Control+z')
    heads_become(page, ['V1', 'music', 'A1'], '되돌리기')
    page.keyboard.press('Control+Shift+z')
    heads_become(page, ['V1', 'A1', 'music'], '다시 하기')
    pick(right_click(page, 'A1', 'A1 트랙 메뉴'), '아래로 옮기기')
    heads_become(page, ['V1', 'music', 'A1'], '아래로 옮기기')
    focus_on(page, 'A1', '내린 뒤')
    check_rows(page, '오디오 트랙 둘')


def keys(env, page, ctx):
    target = stacked(env, ctx, '트랙 메뉴 키')
    open_editor(env, page, target)
    for key in ('Shift+F10', 'ContextMenu'):
        head(page, 'V1').focus()
        page.keyboard.press(key)
        found = menu(page, 'V1 트랙 메뉴')
        found.wait_for(timeout=3000)
        check_inside_window(page, found, f'{key} 메뉴')
        entries = found.get_by_role('menuitem')
        check(entries.nth(0).evaluate(FOCUSED_JS), f'{key}: 첫 항목에 초점이 없습니다')
        page.keyboard.press('ArrowDown')
        check(entries.nth(1).evaluate(FOCUSED_JS), f'{key}: 아래 화살표가 다음 항목으로 가지 않습니다')
        page.keyboard.press('ArrowUp')
        page.keyboard.press('ArrowUp')
        check(entries.nth(3).evaluate(FOCUSED_JS), f'{key}: 위 화살표가 마지막 항목으로 돌지 않습니다')
        page.keyboard.press('Escape')
        check(found.count() == 0, f'{key}: Esc로 닫히지 않습니다')
        focus_on(page, 'V1', f'{key} Esc 뒤')
    head(page, 'V1').focus()
    page.keyboard.press('Shift+F10')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    focus_on(page, 'V2', '키보드로 올린 뒤')
    settle(page)
    check(cut_tracks(env, target) == {'c_low': 2, 'c_high': 1}, '키보드 실행이 저장되지 않았습니다')

    page.evaluate('() => { const all = [...document.querySelectorAll("button, a[href], input, [tabindex]:not([tabindex=\\"-1\\"])")].filter((el) => !el.disabled && el.getClientRects().length); all[all.findIndex((el) => el.closest(".tl")) - 1].focus(); }')
    for stop in ('V2', 'V1', 'music'):
        page.keyboard.press('Tab')
        focus_on(page, stop, f'Tab 순서 {stop}')
    page.keyboard.press('Tab')
    check(page.get_by_role('button', name='음악 줄에 소리 더하기').evaluate(FOCUSED_JS), '음악 머리 다음 Tab이 소리 더하기가 아닙니다')

    ruler = page.locator('.tl-heads .ruler-head')
    ruler.click(button='right')
    found = menu(page, '트랙 추가')
    found.wait_for(timeout=3000)
    check(items(found) == [('비디오 트랙 추가', False), ('오디오 트랙 추가', False)], f'눈금 머리 메뉴 항목이 다릅니다: {items(found)}')
    page.keyboard.press('Escape')
    check(ruler.evaluate(FOCUSED_JS), 'Esc 뒤 초점이 눈금 머리로 돌아가지 않습니다')
    ruler.click(button='right')
    pick(menu(page, '트랙 추가'), '비디오 트랙 추가')
    focus_on(page, 'V3', '눈금 머리에서 비디오 트랙 추가')
    ruler.click(button='right')
    pick(menu(page, '트랙 추가'), '오디오 트랙 추가')
    focus_on(page, 'A1', '눈금 머리에서 오디오 트랙 추가')

    page.get_by_role('button', name='음악 줄에 소리 더하기').click()
    menu(page, '소리 더하기').wait_for()
    page.get_by_role('button', name='음악 줄에 소리 더하기').click(button='right')
    menu(page, '음악 트랙 메뉴').wait_for(timeout=3000)
    check(page.get_by_role('menu').count() == 1, '「+」 우클릭 뒤 소리 메뉴와 트랙 메뉴가 함께 열려 있습니다')
    page.keyboard.press('Escape')
    page.get_by_role('button', name='음악 줄에 소리 더하기').click()
    menu(page, '소리 더하기').wait_for()
    right_click(page, 'V1', 'V1 트랙 메뉴')
    page.keyboard.press('Escape')
    page.locator('.tl-lane[data-track="V3"]').click(button='right', position={'x': 200, 'y': 20})
    menu(page, '빈 공간').wait_for()
    right_click(page, 'V1', 'V1 트랙 메뉴')
    page.keyboard.press('Escape')
    page.get_by_role('button', name='음악 줄에 소리 더하기').click()
    menu(page, '소리 더하기').wait_for()
    check(page.get_by_role('menu').count() == 1, '소리 메뉴와 다른 메뉴가 함께 열려 있습니다')
    page.keyboard.press('Escape')

    right_click(page, 'V1', 'V1 트랙 메뉴')
    page.set_viewport_size({'width': 360 if ctx['width'] > 360 else 1100, 'height': 1000})
    page.wait_for_timeout(300)
    check(page.get_by_role('menu').count() == 0, '창 크기를 바꿔도 메뉴가 남습니다')
    check_rows(page, '창 크기를 바꾼 뒤')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(300)


def scrolled(env, page, ctx):
    target = stacked(env, ctx, '트랙 메뉴 스크롤')
    open_editor(env, page, target)
    plus = page.get_by_role('button', name='확대', exact=True)
    for _ in range(6):
        if plus.is_enabled():
            plus.click()
    page.locator('.tl').evaluate('el => { el.scrollLeft = 150; }')
    page.wait_for_timeout(200)
    before = page.locator('.tl').evaluate('el => el.scrollLeft')
    check(before > 0, '타임라인이 가로로 스크롤되지 않는 자료입니다')
    pick(right_click(page, 'V1', 'V1 트랙 메뉴'), '위로 옮기기')
    focus_on(page, 'V2', '스크롤한 채 옮긴 뒤')
    page.keyboard.press('Shift+F10')
    menu(page, 'V2 트랙 메뉴').wait_for()
    page.keyboard.press('Escape')
    after = page.locator('.tl').evaluate('el => el.scrollLeft')
    check(after == before, f'트랙 메뉴가 타임라인 가로 스크롤을 옮겼습니다: {before} -> {after}')
    for stop in ('Shift+Tab', 'Tab', 'Tab'):
        page.keyboard.press(stop)
        after = page.locator('.tl').evaluate('el => el.scrollLeft')
        check(after == before, f'트랙 머리의 {stop}이 타임라인 가로 스크롤을 옮겼습니다: {before} -> {after}')
    for top in range(3, 7):
        head(page, 'V1').focus()
        page.keyboard.press('Shift+F10')
        page.keyboard.press('Enter')
        head(page, f'V{top}').wait_for()
        check(page.locator('.tl').evaluate('el => el.scrollLeft') == before, f'V{top} 추가가 가로 스크롤을 옮겼습니다')
    heads_become(page, ['V6', 'V5', 'V4', 'V3', 'V2', 'V1', 'music'], '트랙 여섯')
    page.locator('.tl').evaluate('el => { el.scrollTop = 0; }')
    head(page, 'V1').focus()
    page.keyboard.press('Shift+F10')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    focus_on(page, 'V2', '세로로 스크롤한 채 옮긴 뒤')
    page.locator('.tl').evaluate('el => { el.scrollTop = 0; }')
    head(page, 'V5').focus()
    page.locator('.tl').evaluate('el => { el.scrollTop = el.scrollHeight; }')
    page.keyboard.press('Shift+Tab')
    focus_on(page, 'V6', '가려진 머리로 Shift+Tab')
    hidden = page.evaluate('() => document.activeElement.getBoundingClientRect().top - document.querySelector(".ruler-head").getBoundingClientRect().bottom')
    check(hidden >= -1, f'초점 받은 트랙 머리가 눈금 머리 밑에 가립니다: {hidden}')
    check(page.locator('.tl').evaluate('el => el.scrollLeft') == before, '세로 이동 중에 가로 스크롤이 움직였습니다')
    check_rows(page, '트랙 여섯')


def open_menu(env, page, ctx):
    target = stacked(env, ctx, '열린 트랙 메뉴')
    batch(env, target, [{'op': 'audio.set_track', 'args': {'track': 'music'}}, {'op': 'audio.set_track', 'args': {'track': LONG_FILE, 'kind': 'sfx'}}])
    open_editor(env, page, target)
    check_rows(page, '긴 트랙 이름')
    right_click(page, 'V1', 'V1 트랙 메뉴')


def failed(env, page, ctx):
    target = stacked(env, ctx, '트랙 저장 실패')
    open_editor(env, page, target)
    page.route('**/batch', json_route(500, {'error': 'probe'}))
    pick(right_click(page, 'V1', 'V1 트랙 메뉴'), '비디오 트랙 추가')
    page.locator('.toast', has_text='저장하지 못해 되돌렸어요').wait_for()
    heads_become(page, ['V2', 'V1', 'music'], '저장 실패')
    focus_on(page, 'V1', '저장 실패 뒤')
    page.unroute('**/batch')


def worker(env, page, ctx):
    target = stacked(env, ctx, '트랙 작업자')
    page.route('**/api/me', json_route(200, WORKER))
    open_editor(env, page, target)
    for selector in ('.tl-head[data-track="V1"]', '.tl-head[data-track="music"]', '.tl-head.ruler-head'):
        page.locator(selector).click(button='right')
        page.wait_for_timeout(150)
        check(page.get_by_role('menu').count() == 0, f'작업자 화면에서 {selector} 메뉴가 열립니다')
    check(page.locator('.tl-heads [tabindex]').count() == 0, '작업자 화면의 트랙 머리가 초점을 받습니다')
    check_rows(page, '작업자')


def check_heads(page, what, width, icons):
    page.wait_for_timeout(200)
    column = page.locator('.tl-heads').bounding_box()['width']
    check(abs(column - width) <= 1, f'{what}: 머리 열 폭이 {width}px이 아닙니다: {column}')
    found = page.evaluate(HEAD_FIT_JS)
    spilled = [item for item in found if item['spill'] > 0.5]
    check(not spilled, f'{what}: 머리 내용이 머리 밖으로 넘칩니다: {spilled}')
    cut = [item for item in found if item['cut'] > 0]
    check(not cut, f'{what}: 비디오 트랙 이름이 말줄임됩니다: {cut}')
    check({item['icon'] for item in found if item['icon'] is not None} == {icons}, f'{what}: 머리 아이콘 표시가 다릅니다: {found}')
    check_rows(page, what)


def narrow(env, page, ctx):
    shorts = env.dev.project(f'좁은 머리 숏츠 {ctx["width"]} {time.time_ns() % 100000}', 'shorts50', '서소영의 작업실')
    page.goto(f'{env.dev.url}/p/{shorts["id"]}/edit')
    page.locator('.stl .lh > svg').first.wait_for(state='attached')
    check(all(icon.is_visible() for icon in page.locator('.stl .lh > svg').all()), '숏츠 편집기의 줄 머리 아이콘이 사라졌습니다')
    target = project(env, ctx, '좁은 머리 열', grid=True)
    batch(env, target, [{'op': 'track.add_video', 'args': {}},
                        {'op': 'text.add', 'args': {'id': 't_ko', 'lang': 'ko', 'slot': 'caption', 'seq_in': 60, 'seq_out': 240, 'text': '검을 들어라'}},
                        {'op': 'audio.set_track', 'args': {'track': 'music'}}, {'op': 'audio.set_track', 'args': {'track': LONG_FILE, 'kind': 'sfx'}}])
    open_editor(env, page, target)
    if ctx['width'] <= 1024:
        check_heads(page, '좁은 창', 64, False)
        return
    check_heads(page, '기본 폭', 96, True)
    splitter = page.get_by_role('separator', name='편집 트랙 머리 크기')
    splitter.focus()
    for _ in range(8):
        page.keyboard.press('ArrowRight')
    check_heads(page, '넓힌 폭', 176, True)
    for _ in range(20):
        page.keyboard.press('ArrowLeft')
    head(page, 'V1').focus()
    check_heads(page, '최소 폭', 64, False)


def remove_empty(env, page, ctx):
    target = stacked(env, ctx, '빈 트랙 삭제')
    batch(env, target, [{'op': 'track.add_video', 'args': {}}])
    open_editor(env, page, target)
    heads_become(page, ['V3', 'V2', 'V1', 'music'], '빈 트랙')
    pick(right_click(page, 'V3', 'V3 트랙 메뉴'), '트랙 삭제')
    page.wait_for_timeout(150)
    check(page.get_by_role('dialog').count() == 0, '빈 트랙 삭제에 확인 창이 떴습니다')
    heads_become(page, ['V2', 'V1', 'music'], '빈 트랙 삭제')
    focus_on(page, 'V2', '빈 트랙 삭제 뒤')
    settle(page)
    check(doc(env, target)['video_tracks'] == 2, f'빈 트랙 삭제가 저장되지 않았습니다: {doc(env, target).get("video_tracks")}')
    page.keyboard.press('Control+z')
    heads_become(page, ['V3', 'V2', 'V1', 'music'], '빈 트랙 되돌리기')
    settle(page)
    check(doc(env, target)['video_tracks'] == 3, '빈 트랙 되돌리기가 저장되지 않았습니다')


def remove_focus_14(env, page, ctx):
    target = stacked(env, ctx, '트랙 삭제 초점')
    open_editor(env, page, target)
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    text = dialog.inner_text()
    check('V2' in text and '항목 1개' in text, f'확인 창에 트랙 이름과 항목 수가 없습니다: {text}')
    check(focused_text(page) == '취소', f'확인 창을 열었는데 초점이 취소가 아닙니다: {focused_text(page)}')


def remove_tab_15(env, page, ctx):
    target = stacked(env, ctx, '트랙 삭제 Tab')
    open_editor(env, page, target)
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    check(focused_text(page) == '취소', f'확인 창 첫 초점이 취소가 아닙니다: {focused_text(page)}')
    page.keyboard.press('Tab')
    check(focused_text(page) == '삭제', f'Tab이 삭제로 가지 않습니다: {focused_text(page)}')
    page.keyboard.press('Shift+Tab')
    check(focused_text(page) == '취소', f'Shift+Tab이 취소로 돌아오지 않습니다: {focused_text(page)}')
    page.keyboard.press('Enter')
    check(dialog.count() == 0, 'Enter로 확인 창이 닫히지 않습니다')
    focus_on(page, 'V2', 'Enter 뒤')
    check(cut_tracks(env, target) == {'c_low': 1, 'c_high': 2}, 'Enter로 취소했는데 문서가 바뀌었습니다')
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    page.keyboard.press('Escape')
    check(dialog.count() == 0, 'Esc로 확인 창이 닫히지 않습니다')
    focus_on(page, 'V2', 'Esc 뒤')
    check(cut_tracks(env, target) == {'c_low': 1, 'c_high': 2}, 'Esc로 취소했는데 문서가 바뀌었습니다')
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    dialog.get_by_role('button', name='취소').click()
    check(dialog.count() == 0, '취소로 확인 창이 닫히지 않습니다')
    focus_on(page, 'V2', '취소 뒤')
    check(cut_tracks(env, target) == {'c_low': 1, 'c_high': 2}, '취소했는데 문서가 바뀌었습니다')


def remove_narrow_16(env, page, ctx):
    target = stacked(env, ctx, '좁은 트랙 삭제')
    open_editor(env, page, target)
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    check_inside_window(page, dialog, '좁은 트랙 삭제 창')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭 트랙 삭제 창에서 문서 가로 스크롤이 생깁니다')
    check(focused_text(page) == '취소', f'좁은 폭에서 초점이 취소가 아닙니다: {focused_text(page)}')
    page.keyboard.press('Escape')
    focus_on(page, 'V2', '좁은 폭 Esc 뒤')


def remove_error_17(env, page, ctx):
    target = stacked(env, ctx, '트랙 삭제 실패')
    open_editor(env, page, target)
    before = cut_tracks(env, target)
    page.route('**/batch', json_route(500, {'error': 'probe'}))
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    dialog.get_by_role('button', name='삭제').click()
    page.locator('.toast', has_text='저장하지 못해 되돌렸어요').wait_for()
    heads_become(page, ['V2', 'V1', 'music'], '저장 실패')
    page.locator('.tl-lane[data-track="V2"] [data-cut="c_high"]').wait_for()
    check(cut_tracks(env, target) == before, '저장 실패 뒤 트랙과 항목이 돌아오지 않았습니다')
    focus_on(page, 'V2', '저장 실패 뒤')
    page.unroute('**/batch')


def remove_resize_18(env, page, ctx):
    target = stacked(env, ctx, '트랙 삭제 창 크기')
    open_editor(env, page, target)
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    check_inside_window(page, dialog, '넓은 트랙 삭제 창')
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(300)
    check(dialog.count() == 1, '창 크기를 바꾸자 확인 창이 사라집니다')
    check_inside_window(page, dialog, '좁힌 트랙 삭제 창')
    check(focused_text(page) == '취소', f'창 크기를 바꾸자 초점이 취소에서 벗어납니다: {focused_text(page)}')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(300)
    check(dialog.count() == 1, '넓힌 뒤 확인 창이 사라집니다')
    check_inside_window(page, dialog, '넓힌 트랙 삭제 창')
    page.keyboard.press('Escape')
    focus_on(page, 'V2', '창 크기를 바꾼 뒤 Esc')
    check(cut_tracks(env, target) == {'c_low': 1, 'c_high': 2}, '창 크기를 바꾼 사이 문서가 바뀌었습니다')


def remove_audio(env, page, ctx):
    target = env.dev.project(f'오디오 트랙 삭제 {ctx["width"]} {time.time_ns() % 100000}', 'longform', '라이브러리 시험')
    music = env.seed.media(target, 'theme_b_rough_mix.wav', 'music', (env.seed.fixtures / 'theme.wav').read_bytes())
    batch(env, target, [{'op': 'audio.set_track', 'args': {'track': 'music'}},
                        {'op': 'audio.set_track', 'args': {'track': 'A1', 'kind': 'sfx'}},
                        {'op': 'audio.add_clip', 'args': {'id': 'a1', 'track': 'A1', 'media': music['id'], 'seq_in': 0, 'seq_out': 120}}])
    open_editor(env, page, target)
    heads_become(page, ['V1', 'A1', 'music'], '처음')
    dialog = remove_dialog(page, 'A1', 'A1 트랙 메뉴')
    check('항목 1개' in dialog.inner_text(), f'오디오 확인 창에 항목 수가 없습니다: {dialog.inner_text()}')
    dialog.get_by_role('button', name='삭제').click()
    heads_become(page, ['V1', 'music'], '오디오 트랙 삭제 뒤')
    focus_on(page, 'music', '오디오 삭제 뒤')
    settle(page)
    audio = doc(env, target)['audio']
    check(audio['clips'] == [] and 'A1' not in audio['tracks'], f'오디오 트랙과 클립이 지워지지 않았습니다: {audio}')
    page.keyboard.press('Control+z')
    heads_become(page, ['V1', 'A1', 'music'], '오디오 되돌리기')
    settle(page)
    audio = doc(env, target)['audio']
    check(len(audio['clips']) == 1 and 'A1' in audio['tracks'], '오디오 트랙 되돌리기가 저장되지 않았습니다')


WIDTHS = [1440, 1100, 360]
STATES = [
    ('tracks-video', video, WIDTHS, ()),
    ('tracks-audio', audio, WIDTHS, ()),
    ('tracks-remove-empty', remove_empty, WIDTHS, ()),
    ('tracks-remove-focus-14', remove_focus_14, [1440], ()),
    ('tracks-remove-tab-15', remove_tab_15, [1440], ()),
    ('tracks-remove-narrow-16', remove_narrow_16, [360], ()),
    ('tracks-remove-error-17', remove_error_17, [1440, 360], SAVE_FAILED),
    ('tracks-remove-resize-18', remove_resize_18, [1440], ()),
    ('tracks-remove-audio', remove_audio, WIDTHS, ()),
    ('tracks-keys', keys, WIDTHS, ()),
    ('tracks-scrolled', scrolled, [1440], ()),
    ('tracks-menu', open_menu, WIDTHS, OPEN_MENU),
    ('tracks-save-failed', failed, [1440, 360], SAVE_FAILED),
    ('tracks-worker', worker, WIDTHS, ()),
    ('tracks-narrow-heads', narrow, WIDTHS, ()),
]
