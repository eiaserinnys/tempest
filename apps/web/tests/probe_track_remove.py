import time

from probe_editor import doc, open_editor, project, settle
from probe_support import check, check_inside_window, json_route
from probe_tracks import SAVE_FAILED, WIDTHS, batch, cut_tracks, focus_on, head, heads_become, items, menu, pick, right_click, stacked


def remove_dialog(page, track, name):
    found = right_click(page, track, name)
    check(items(found)[-1] == ('트랙 지우기', False), f'{name}: 마지막 항목이 트랙 지우기가 아닙니다: {items(found)}')
    pick(found, '트랙 지우기')
    dialog = page.get_by_role('dialog', name='트랙 지우기')
    dialog.wait_for(timeout=3000)
    return dialog


def focused_text(page):
    return page.evaluate('() => document.activeElement?.textContent?.trim()')


def remove_empty(env, page, ctx):
    target = stacked(env, ctx, '빈 트랙 지우기')
    batch(env, target, [{'op': 'track.add_video', 'args': {}}])
    open_editor(env, page, target)
    heads_become(page, ['V3', 'V2', 'V1', 'music'], '빈 트랙')
    pick(right_click(page, 'V3', 'V3 트랙 메뉴'), '트랙 지우기')
    page.wait_for_timeout(150)
    check(page.get_by_role('dialog').count() == 0, '빈 트랙 지우기에 확인 창이 떴습니다')
    heads_become(page, ['V2', 'V1', 'music'], '빈 트랙 지우기')
    focus_on(page, 'V2', '빈 트랙 지우기 뒤')
    settle(page)
    check(doc(env, target)['video_tracks'] == 2, f'빈 트랙 지우기가 저장되지 않았습니다: {doc(env, target)["video_tracks"]}')
    page.keyboard.press('Control+z')
    heads_become(page, ['V3', 'V2', 'V1', 'music'], '빈 트랙 되돌리기')
    settle(page)
    check(doc(env, target)['video_tracks'] == 3, '빈 트랙 되돌리기가 저장되지 않았습니다')


def remove_focus_14(env, page, ctx):
    target = stacked(env, ctx, '트랙 지우기 초점')
    open_editor(env, page, target)
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    text = dialog.inner_text()
    check('「V2」 트랙과 항목 1개' in text, f'확인 창에 트랙 이름과 항목 수가 없습니다: {text}')
    check(focused_text(page) == '취소', f'확인 창을 열었는데 초점이 취소가 아닙니다: {focused_text(page)}')


def remove_tab_15(env, page, ctx):
    target = stacked(env, ctx, '트랙 지우기 Tab')
    open_editor(env, page, target)
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    check(focused_text(page) == '취소', f'확인 창 첫 초점이 취소가 아닙니다: {focused_text(page)}')
    page.keyboard.press('Tab')
    check(focused_text(page) == '지우기', f'Tab이 지우기로 가지 않습니다: {focused_text(page)}')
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
    target = stacked(env, ctx, '좁은 트랙 지우기')
    open_editor(env, page, target)
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    check_inside_window(page, dialog, '좁은 트랙 지우기 창')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭 트랙 지우기 창에서 문서 가로 스크롤이 생깁니다')
    check(focused_text(page) == '취소', f'좁은 폭에서 초점이 취소가 아닙니다: {focused_text(page)}')
    page.keyboard.press('Escape')
    focus_on(page, 'V2', '좁은 폭 Esc 뒤')


def remove_error_17(env, page, ctx):
    target = stacked(env, ctx, '트랙 지우기 실패')
    open_editor(env, page, target)
    before = cut_tracks(env, target)
    page.route('**/batch', json_route(500, {'error': 'probe'}))
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    dialog.get_by_role('button', name='지우기').click()
    page.locator('.toast', has_text='저장하지 못해 되돌렸어요').wait_for()
    heads_become(page, ['V2', 'V1', 'music'], '저장 실패')
    page.locator('.tl-lane[data-track="V2"] [data-cut="c_high"]').wait_for()
    check(cut_tracks(env, target) == before, '저장 실패 뒤 트랙과 항목이 돌아오지 않았습니다')
    focus_on(page, 'V2', '저장 실패 뒤')
    page.unroute('**/batch')


def remove_resize_18(env, page, ctx):
    target = stacked(env, ctx, '트랙 지우기 창 크기')
    open_editor(env, page, target)
    dialog = remove_dialog(page, 'V2', 'V2 트랙 메뉴')
    check_inside_window(page, dialog, '넓은 트랙 지우기 창')
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(300)
    check(dialog.count() == 1, '창 크기를 바꾸자 확인 창이 사라집니다')
    check_inside_window(page, dialog, '좁힌 트랙 지우기 창')
    check(focused_text(page) == '취소', f'창 크기를 바꾸자 초점이 취소에서 벗어납니다: {focused_text(page)}')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(300)
    check(dialog.count() == 1, '넓힌 뒤 확인 창이 사라집니다')
    check_inside_window(page, dialog, '넓힌 트랙 지우기 창')
    page.keyboard.press('Escape')
    focus_on(page, 'V2', '창 크기를 바꾼 뒤 Esc')
    check(cut_tracks(env, target) == {'c_low': 1, 'c_high': 2}, '창 크기를 바꾼 사이 문서가 바뀌었습니다')


def remove_audio(env, page, ctx):
    target = env.dev.project(f'오디오 트랙 지우기 {ctx["width"]} {time.time_ns() % 100000}', 'longform', '라이브러리 시험')
    music = env.seed.media(target, 'theme_b_rough_mix.wav', 'music', (env.seed.fixtures / 'theme.wav').read_bytes())
    batch(env, target, [{'op': 'audio.set_track', 'args': {'track': 'music'}},
                        {'op': 'audio.set_track', 'args': {'track': 'A1', 'kind': 'sfx'}},
                        {'op': 'audio.add_clip', 'args': {'id': 'a1', 'track': 'A1', 'media': music['id'], 'seq_in': 0, 'seq_out': 120}}])
    open_editor(env, page, target)
    heads_become(page, ['V1', 'A1', 'music'], '처음')
    dialog = remove_dialog(page, 'A1', 'A1 트랙 메뉴')
    check('항목 1개' in dialog.inner_text(), f'오디오 확인 창에 항목 수가 없습니다: {dialog.inner_text()}')
    dialog.get_by_role('button', name='지우기').click()
    heads_become(page, ['V1', 'music'], '오디오 트랙 지우기 뒤')
    focus_on(page, 'music', '오디오 삭제 뒤')
    settle(page)
    audio = doc(env, target)['audio']
    check(audio['clips'] == [] and 'A1' not in audio['tracks'], f'오디오 트랙과 클립이 지워지지 않았습니다: {audio}')
    page.keyboard.press('Control+z')
    heads_become(page, ['V1', 'A1', 'music'], '오디오 되돌리기')
    settle(page)
    audio = doc(env, target)['audio']
    check(len(audio['clips']) == 1 and 'A1' in audio['tracks'], '오디오 트랙 되돌리기가 저장되지 않았습니다')


def remove_v1_three(env, page, ctx):
    target = stacked(env, ctx, 'V1 지우기 셋')
    batch(env, target, [{'op': 'track.add_video', 'args': {}}])
    open_editor(env, page, target)
    heads_become(page, ['V3', 'V2', 'V1', 'music'], 'V1 셋 처음')
    dialog = remove_dialog(page, 'V1', 'V1 트랙 메뉴')
    check('「V1」 트랙과 항목 1개' in dialog.inner_text(), f'확인 창 글에 트랙 이름과 항목 수가 없습니다: {dialog.inner_text()}')
    dialog.get_by_role('button', name='지우기').click()
    heads_become(page, ['V2', 'V1', 'music'], 'V1 셋 지우기 뒤')
    focus_on(page, 'V1', '셋에서 V1을 지운 뒤')
    settle(page)
    check(cut_tracks(env, target) == {'c_high': 1}, f'V1을 지운 뒤 항목이 당겨지지 않았습니다: {cut_tracks(env, target)}')


def remove_v1_empty_three(env, page, ctx):
    scenes = env.library()['scenes']
    target = project(env, ctx, '빈 V1 지우기 셋', grid=False)
    batch(env, target, [{'op': 'cut.add', 'args': {'id': 'c_high', 'media': scenes[1]['media'], 'scene': scenes[1]['id'],
                                                   'src_in_t': scenes[1]['in_t'], 'src_out_t': scenes[1]['out_t'], 'seq_in': 0, 'track': 2}},
                        {'op': 'track.add_video', 'args': {}}])
    open_editor(env, page, target)
    heads_become(page, ['V3', 'V2', 'V1', 'music'], '빈 V1 셋 처음')
    pick(right_click(page, 'V1', 'V1 트랙 메뉴'), '트랙 지우기')
    check(page.get_by_role('dialog').count() == 0, '빈 V1 지우기에 확인 창이 떴습니다')
    heads_become(page, ['V2', 'V1', 'music'], '빈 V1 셋 지우기 뒤')
    focus_on(page, 'V1', '셋에서 빈 V1을 지운 뒤')
    settle(page)
    check(doc(env, target)['video_tracks'] == 2 and cut_tracks(env, target) == {'c_high': 1}, '빈 V1 지우기가 저장되지 않았습니다')


def remove_v1_two(env, page, ctx):
    target = stacked(env, ctx, 'V1 지우기 둘')
    open_editor(env, page, target)
    heads_become(page, ['V2', 'V1', 'music'], 'V1 둘 처음')
    dialog = remove_dialog(page, 'V1', 'V1 트랙 메뉴')
    dialog.get_by_role('button', name='지우기').click()
    heads_become(page, ['V1', 'music'], 'V1 둘 지우기 뒤')
    focus_on(page, 'V1', '둘에서 V1을 지운 뒤')
    settle(page)
    check(cut_tracks(env, target) == {'c_high': 1}, f'V1을 지운 뒤 항목이 당겨지지 않았습니다: {cut_tracks(env, target)}')


STATES = [
    ('tracks-remove-empty', remove_empty, WIDTHS, ()),
    ('tracks-remove-v1-three', remove_v1_three, [1440], ()),
    ('tracks-remove-v1-empty-three', remove_v1_empty_three, [1440], ()),
    ('tracks-remove-v1-two', remove_v1_two, [1440], ()),
    ('tracks-remove-focus-14', remove_focus_14, [1440], ()),
    ('tracks-remove-tab-15', remove_tab_15, [1440], ()),
    ('tracks-remove-narrow-16', remove_narrow_16, [360], ()),
    ('tracks-remove-error-17', remove_error_17, [1440, 360], SAVE_FAILED),
    ('tracks-remove-resize-18', remove_resize_18, [1440], ()),
    ('tracks-remove-audio', remove_audio, WIDTHS, ()),
]
