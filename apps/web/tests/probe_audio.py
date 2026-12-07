import time
from fractions import Fraction

from probe_editor import doc, open_editor
from probe_inspector import REJECTED, WORKER
from probe_support import check, check_inside_window, json_route

FPS = Fraction(60000, 1001)
MUSIC = 'theme_main_mix.wav'
SECOND = 'theme_second_take.wav'
HIT = 'sword_hit_impact_long_reverb_close_mic_take_07_final.wav'
SONG_FRAMES = round(30 * FPS)
FOCUSED_JS = 'el => el === document.activeElement'
LABEL_FIT_JS = 'el => el.getBoundingClientRect().width > 0 && el.scrollWidth <= el.clientWidth'
SAVE_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '저장 실패 안내를 보이려고 일부러 만든 500 응답'}, *REJECTED[1:])
MENU = ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 소리 파일 메뉴가 뒤 타임라인과 미리보기를 덮는 것은 의도한 겹침'},
        {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 메뉴의 그림자가 덮은 뒤 화면 글자'})


def sound_set(env, ctx, name, files=True):
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '소리 편집 시험')
    if not files:
        return target, {}
    theme = (env.seed.fixtures / 'theme.wav').read_bytes()
    media = {
        MUSIC: env.seed.media(target, MUSIC, 'music', theme),
        SECOND: env.seed.media(target, SECOND, 'music', theme + b'\0' * 2, bpm=128),
        HIT: env.seed.media(target, HIT, 'music', theme + b'\0' * 4),
    }
    batch(env, target, [
        {'op': 'audio.add_clip', 'args': {'id': 'a_music', 'track': 'music', 'media': media[MUSIC]['id'], 'seq_in': 0, 'seq_out': SONG_FRAMES}},
        {'op': 'marker.set_beat_grid', 'args': {'source': media[MUSIC]['id']}},
        {'op': 'audio.set_track', 'args': {'track': 'sfx', 'kind': 'sfx'}},
        {'op': 'audio.add_clip', 'args': {'id': 'a_hit', 'track': 'sfx', 'media': media[HIT]['id'], 'seq_in': 120, 'seq_out': 420}},
    ])
    return target, media


def batch(env, target, ops):
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'audio-{time.time_ns()}', 'ops': ops})


def version_of(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']


def clips(env, target):
    return {clip['id']: clip for clip in doc(env, target)['audio']['clips']}


def wait_doc(env, page, target, ok, what):
    for _ in range(40):
        current = doc(env, target)
        if ok(current):
            return current
        page.wait_for_timeout(150)
    raise AssertionError(f'{what}: 저장 문서가 바뀌지 않았습니다: {doc(env, target)["audio"]["clips"]}')


def wait_clip(env, page, target, clip_id, expected, what):
    wait_doc(env, page, target, lambda d: any(c['id'] == clip_id and all(c[k] == v for k, v in expected.items()) for c in d['audio']['clips']), what)


def clip_of(page, clip_id):
    return page.locator(f'.clip.aud[data-clip="{clip_id}"]')


def panel_of(page):
    return page.get_by_role('complementary', name='고른 소리')


def field(page, name):
    return panel_of(page).get_by_label(name, exact=True)


def enter(page, name, value):
    box = field(page, name)
    box.fill(value)
    box.press('Enter')


def shown(page, name, value):
    page.wait_for_function('([name, value]) => document.querySelector(`.insp input[aria-label="${name}"]`)?.value === value && !document.querySelector(".saved").textContent.includes("저장 중")', arg=[name, value])


def opened(env, page, target, clip_id='a_hit'):
    open_editor(env, page, target)
    clip_of(page, clip_id).click()
    panel_of(page).wait_for()


def drag(page, clip_id, dx, release=True):
    box = clip_of(page, clip_id).bounding_box()
    x, y = box['x'] + min(box['width'] / 2, 60), box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx / 2, y, steps=4)
    page.mouse.move(x + dx, y, steps=4)
    if release:
        page.mouse.up()


def per_frame(page, clip_id, frames):
    return clip_of(page, clip_id).bounding_box()['width'] / frames


def rest(page):
    page.locator('section.tl').evaluate('el => { el.scrollLeft = 0; }')


def audio_select(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 고르기')
    open_editor(env, page, target)
    clip_of(page, 'a_hit').click()
    panel = panel_of(page)
    panel.wait_for()
    check(panel.get_by_role('heading').inner_text() == HIT, f'속성창에 소리 이름이 보이지 않습니다: {panel.inner_text()}')
    check(clip_of(page, 'a_hit').get_attribute('aria-pressed') == 'true', '고른 소리 클립이 눌린 상태가 아닙니다')
    check(field(page, '음량').input_value() == '0', f'음량 칸이 0이 아닙니다: {field(page, "음량").input_value()}')
    enter(page, '음량', '-6')
    wait_clip(env, page, target, 'a_hit', {'level_db': -6}, '음량 -6 dB')
    shown(page, '음량', '-6')
    clip_of(page, 'a_hit').click()
    page.keyboard.press('Delete')
    wait_doc(env, page, target, lambda d: [c['id'] for c in d['audio']['clips']] == ['a_music'], 'Delete로 지우기')
    page.wait_for_function('() => document.querySelectorAll(".clip.aud").length === 1')
    check(panel.count() == 0, '지운 뒤에도 속성창이 남았습니다')
    page.get_by_role('button', name='되돌리기').click()
    wait_clip(env, page, target, 'a_hit', {'level_db': -6}, '지운 소리 되돌리기')
    clip_of(page, 'a_hit').click()
    page.keyboard.press('Backspace')
    wait_doc(env, page, target, lambda d: len(d['audio']['clips']) == 1, 'Backspace로 지우기')
    page.get_by_role('button', name='되돌리기').click()
    clip_of(page, 'a_hit').click()
    panel.wait_for()
    rest(page)


def audio_trim_fade(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 다듬기')
    opened(env, page, target)
    enter(page, '시작', '150')
    wait_clip(env, page, target, 'a_hit', {'seq_in': 150, 'seq_out': 420}, '시작 30프레임 늦추기')
    start = clips(env, target)['a_hit']['src_in_t']
    check(Fraction(start['num'], start['den']) == 30 / FPS, f'src_in_t가 30프레임만큼 늘지 않았습니다: {start}')
    shown(page, '시작', '150')
    enter(page, '끝', '390')
    wait_clip(env, page, target, 'a_hit', {'seq_in': 150, 'seq_out': 390}, '끝 30프레임 당기기')
    shown(page, '끝', '390')
    enter(page, '페이드 인', '0.5')
    wait_clip(env, page, target, 'a_hit', {'fade_in': round(0.5 * FPS)}, '페이드 인 0.5초')
    shown(page, '페이드 인', '0.5')
    enter(page, '페이드 아웃', '0.5')
    wait_clip(env, page, target, 'a_hit', {'fade_out': round(0.5 * FPS)}, '페이드 아웃 0.5초')
    shown(page, '페이드 아웃', '0.5')
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    enter(page, '시작', '999')
    wait_clip(env, page, target, 'a_hit', {'seq_in': 389, 'seq_out': 390}, '시작이 끝을 넘으면 1프레임을 남깁니다')
    shown(page, '시작', '389')
    enter(page, '시작', '0')
    wait_clip(env, page, target, 'a_hit', {'seq_in': 120, 'src_in_t': {'num': 0, 'den': 1}}, '시작은 원본 처음 앞으로 가지 않습니다')
    shown(page, '시작', '120')
    enter(page, '끝', '0')
    wait_clip(env, page, target, 'a_hit', {'seq_out': 121}, '끝이 시작 앞이면 1프레임을 남깁니다')
    shown(page, '끝', '121')
    enter(page, '끝', '999999')
    wait_clip(env, page, target, 'a_hit', {'seq_out': 120 + SONG_FRAMES}, '끝은 원본 길이를 넘지 않습니다')
    shown(page, '끝', str(120 + SONG_FRAMES))
    check(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version'] == version + 4, '범위 방어가 저장을 더 만들었습니다')
    field(page, '시작').fill('abc')
    field(page, '시작').press('Enter')
    check(field(page, '시작').input_value() == '120', '숫자가 아닌 입력이 되돌아가지 않았습니다')
    field(page, '끝').press('Tab')
    page.wait_for_timeout(300)
    check(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version'] == version + 4, '바꾸지 않은 칸이 저장을 만들었습니다')
    check(page.locator('.toast').count() == 0, f'범위 방어 중에 알림이 떴습니다: {page.locator(".toast").all_inner_texts()}')


def audio_drag(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 끌기')
    open_editor(env, page, target)
    scale = per_frame(page, 'a_hit', 300)
    drag(page, 'a_hit', 200)
    wait_doc(env, page, target, lambda d: next(c for c in d['audio']['clips'] if c['id'] == 'a_hit')['seq_in'] != 120, '끌어 옮기기')
    moved = clips(env, target)['a_hit']
    check(abs(moved['seq_in'] - 120 - 200 / scale) <= 8 / scale, f'끈 만큼 옮기지 않았습니다: {moved}')
    check(moved['seq_out'] - moved['seq_in'] == 300 and moved['src_in_t'] == {'num': 0, 'den': 1}, f'끌기가 길이나 원본 시작을 바꿨습니다: {moved}')
    page.wait_for_function('x => Math.abs(parseFloat(document.querySelector(\'[data-clip="a_hit"]\').style.left) - x) < 2', arg=moved['seq_in'] * scale)
    check(clip_of(page, 'a_hit').evaluate(FOCUSED_JS), '끈 뒤 초점이 클립에 없습니다')
    drag(page, 'a_hit', -moved['seq_in'] * scale + 2, release=False)
    check(page.locator('.tl-lane[data-track="sfx"] .clip-ghost').count() == 1, '끄는 동안 놓일 자리 틀이 없습니다')
    check(page.locator('.tl-snap-line').count() == 1, '맞춰 붙는 선이 없습니다')
    page.mouse.up()
    wait_clip(env, page, target, 'a_hit', {'seq_in': 0, 'seq_out': 300}, '처음으로 붙여 놓기')
    page.wait_for_function('() => parseFloat(document.querySelector(\'[data-clip="a_hit"]\').style.left) === 0')
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    drag(page, 'a_hit', 150, release=False)
    page.keyboard.press('Escape')
    page.mouse.up()
    page.wait_for_timeout(400)
    check(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version'] == version, 'Esc로 취소한 끌기가 저장됐습니다')
    check(page.locator('.clip-ghost').count() == 0, 'Esc 뒤에도 놓일 자리 틀이 남았습니다')
    clip_of(page, 'a_hit').click()
    panel_of(page).wait_for()
    check(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version'] == version, '누르기만 했는데 저장됐습니다')


def audio_worker(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 작업자')
    page.route('**/api/me', json_route(200, WORKER))
    opened(env, page, target)
    for name in ('시작', '끝', '페이드 인', '페이드 아웃', '음량'):
        check(field(page, name).is_disabled(), f'작업자 창에서 {name} 칸이 열려 있습니다')
    check(panel_of(page).get_by_role('button', name='소리 빼기').count() == 0, '작업자 창에 빼기 단추가 있습니다')
    check(page.get_by_role('button', name='음악 바꾸기').count() == 0, '작업자 창에 음악 바꾸기가 있습니다')
    check(page.get_by_role('button', name='줄에 소리 더하기').count() == 0, '작업자 창에 소리 더하기가 있습니다')
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    drag(page, 'a_hit', 200)
    page.keyboard.press('Delete')
    page.wait_for_timeout(400)
    check(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version'] == version and clip_of(page, 'a_hit').count() == 1, '작업자 창에서 소리가 바뀌었습니다')
    clip_of(page, 'a_hit').focus()
    for key in ('Control+ArrowRight', 'Meta+ArrowLeft'):
        page.keyboard.press(key)
    page.wait_for_timeout(600)
    check(version_of(env, target) == version and clip_of(page, 'a_hit').get_attribute('data-start') == '120', '작업자 창에서 키보드로 소리가 옮겨졌습니다')
    rest(page)


def music_replace(env, page, ctx):
    target, media = sound_set(env, ctx, '음악 바꾸기')
    open_editor(env, page, target)
    opener = page.get_by_role('button', name='음악 바꾸기')
    opener.click()
    menu = page.get_by_role('menu', name='음악 바꾸기')
    check(menu.get_by_role('menuitemradio').count() == 3, f'고를 소리 파일이 셋이 아닙니다: {menu.inner_text()}')
    check(menu.get_by_role('menuitemradio', name=MUSIC).get_attribute('aria-checked') == 'true', '지금 음악이 표시되지 않습니다')
    check_inside_window(page, menu, '음악 바꾸기 메뉴')
    menu.get_by_role('menuitemradio', name=SECOND).click()
    after = wait_doc(env, page, target, lambda d: d['markers']['beat_grid']['source'] == media[SECOND]['id'], '음악 바꾸기')
    check(next(c for c in after['audio']['clips'] if c['id'] == 'a_music')['media'] == media[SECOND]['id'], '음악 클립의 파일이 바뀌지 않았습니다')
    check(after['markers']['beat_grid']['bpm'] == 128, f'템포가 새 곡의 것이 아닙니다: {after["markers"]["beat_grid"]}')
    check(len(after['audio']['clips']) == 2, '음악을 바꾸자 클립 수가 달라졌습니다')
    page.locator('.bfield', has_text='128.0').wait_for()
    check(opener.evaluate(FOCUSED_JS), '고른 뒤 초점이 음악 바꾸기 단추로 돌아오지 않았습니다')
    page.get_by_text('theme_second_take.wav').first.wait_for()


def audio_add(env, page, ctx):
    target, media = sound_set(env, ctx, '소리 더하기')
    open_editor(env, page, target)
    ruler = page.locator('.tl-ruler').bounding_box()
    page.mouse.click(ruler['x'] + 400, ruler['y'] + ruler['height'] / 2)
    frame = int(page.locator('.pv-stage').get_attribute('data-frame'))
    check(frame > 0, '재생 위치를 옮기지 못했습니다')
    opener = page.get_by_role('button', name='sfx 줄에 소리 더하기')
    opener.click()
    menu = page.get_by_role('menu', name='소리 더하기')
    check_inside_window(page, menu, '소리 더하기 메뉴')
    menu.get_by_role('menuitem', name=SECOND).click()
    after = wait_doc(env, page, target, lambda d: len(d['audio']['clips']) == 3, '소리 더하기')
    added = next(c for c in after['audio']['clips'] if c['id'] not in ('a_music', 'a_hit'))
    check(added['seq_in'] == frame and added['seq_out'] == frame + SONG_FRAMES and added['track'] == 'sfx' and added['media'] == media[SECOND]['id'], f'재생 위치({frame})에 들어가지 않았습니다: {added}')
    page.wait_for_function('() => document.querySelectorAll(".clip.aud").length === 3')
    panel_of(page).wait_for()
    check(panel_of(page).get_by_role('heading').inner_text() == SECOND, '넣은 소리가 골라지지 않았습니다')
    check(opener.evaluate(FOCUSED_JS), '넣은 뒤 초점이 더하기 단추로 돌아오지 않았습니다')


def audio_no_files(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 파일 없음', files=False)
    open_editor(env, page, target)
    page.get_by_role('button', name='음악 줄에 소리 더하기').click()
    menu = page.get_by_role('menu', name='소리 더하기')
    check(menu.get_by_text('올린 소리 파일이 없어요').count() == 1, f'소리 파일 없음 안내가 없습니다: {menu.inner_text()}')
    check(menu.get_by_role('menuitem', name='올리기').evaluate(FOCUSED_JS), '다음 행동에 초점이 없습니다')
    check_inside_window(page, menu, '소리 더하기 메뉴')


STATES = [
    ('audio-select', audio_select, [1440, 360], ()),
    ('audio-trim-fade', audio_trim_fade, [1440], ()),
    ('audio-drag', audio_drag, [1440], ()),
    ('audio-worker', audio_worker, [1440, 360], ()),
    ('music-replace', music_replace, [1440], ()),
    ('audio-add', audio_add, [1440], ()),
    ('audio-no-files', audio_no_files, [1440, 360], MENU),
]
