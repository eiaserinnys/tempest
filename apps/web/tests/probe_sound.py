import json
import time
from urllib.parse import parse_qs, urlsplit

from probe_editor import doc, open_editor, select_cut, settle
from probe_inspector import INSPECTOR_FIT_JS, OVERFLOW_JS, REJECTED
from probe_media import label_scenes
from probe_source import open_source
from probe_support import check, json_route

WORKER = {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}
PLAYING = '[...document.querySelectorAll(".pv-stage audio")].filter(a => !a.paused).length'
GAIN_SPY_JS = '''(() => { window.audioGains = new Map(); const create = AudioContext.prototype.createMediaElementSource;
  AudioContext.prototype.createMediaElementSource = function(el) { const source = create.call(this, el); const connect = source.connect;
    source.connect = function(node) { window.audioGains.set(el, node); return connect.call(this, node); }; return source; }; })()'''
GAIN_JS = '() => [...document.querySelectorAll(".pv-stage audio")].filter(a => !a.paused).map(a => window.audioGains.get(a)?.gain.value)'
FOCUSED_JS = 'el => el === document.activeElement'
LEVEL_JS = 'document.querySelector(\'.insp input[aria-label="원본 소리 음량"]\').value'
SOURCE_PLAY = ':is(.src-left, .src-mon) .transport .ibtn.big'
SAVE_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '저장 실패 안내를 보이려고 일부러 만든 500 응답'}, *REJECTED[1:])
LOAD_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '컷 소리 요청을 일부러 두 번 실패시킨 403 응답'},)
TAG_AUDIO_JS = '''(() => { const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  Object.defineProperty(HTMLAudioElement.prototype, 'src', { configurable: true, get() { return src.get.call(this); }, set(value) { src.set.call(this, `${value}&el=audio`); } }); })()'''
RECORD_JS = '''() => { window.cutSamples = []; const tick = () => { const stage = document.querySelector('.pv-stage');
  window.cutSamples.push({ frame: +stage.dataset.frame, audios: [...stage.querySelectorAll('audio')].map((a, index) => ({ index, src: a.currentSrc,
    paused: a.paused, seeking: a.seeking, ready: a.readyState, time: a.currentTime, gain: window.audioGains.get(a)?.gain.value ?? 0 })) });
  window.cutRecorder = requestAnimationFrame(tick); }; window.cutRecorder = requestAnimationFrame(tick); }'''
STOP_RECORD_JS = '() => { cancelAnimationFrame(window.cutRecorder); return window.cutSamples; }'
FRAME_JS = '() => +document.querySelector(".pv-stage").dataset.frame'
SEQUENCE_CUTS = [(0, 25, 40), (1, 150, 25), (2, 75, 15), (0, 200, 20), (1, 50, 30), (2, 225, 17), (0, 100, 22), (1, 250, 35)]
RETRY_CUTS = [(0, 25, 40), (1, 150, 35), (2, 75, 35), (0, 200, 25)]
RETRY_TARGET = 2


def sounding(env):
    if not hasattr(env, 'sounding'):
        home = env.dev.project('소리 원본', 'longform', '소리 시험')
        media = env.seed.media(home, 'voice_take01.mp4', 'sound')
        env.sounding = (media, label_scenes(env.dev, media))
    return env.sounding


def sound_project(env, ctx, name, media, ops):
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '소리 시험')
    items = media if isinstance(media, list) else [media]
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [item['id'] for item in items]})
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'sound-{time.time_ns()}', 'ops': ops})
    return target


def voiced_cut(env, ctx, name):
    media, scenes = sounding(env)
    return sound_project(env, ctx, name, media, [{'op': 'cut.add_from_scene', 'args': {'id': 'c_voice', 'scene_id': scenes[1]['id'], 'seq_in': 0, 'audio': {'level_db': 0}}}])


def saved(env, page, target, expected, what):
    for _ in range(40):
        audio = doc(env, target)['cuts'][0].get('audio')
        if audio == expected:
            return
        page.wait_for_timeout(150)
    raise AssertionError(f'{what}: 저장 문서의 audio가 {expected}가 아닙니다: {audio}')


def play(page):
    page.locator('.clip.cut .clip-body').first.click()
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.frame === "0"')
    page.get_by_role('button', name='재생').click()
    page.wait_for_function('() => +document.querySelector(".pv-stage").dataset.frame >= 10', timeout=10000)


def stop(page):
    page.get_by_role('button', name='멈춤').click()


def heard(page):
    play(page)
    page.wait_for_function(f'() => {PLAYING} === 1', timeout=5000)
    gains = page.evaluate(GAIN_JS)
    stop(page)
    return gains[0]


def silent(page):
    play(page)
    count = page.evaluate(f'() => {PLAYING}')
    stop(page)
    return count == 0


def scene_drop_sound(env, page, ctx):
    media, scenes = sounding(env)
    target = sound_project(env, ctx, '소리 씬 넣기', media, [{'op': 'marker.set_beat_grid', 'args': {'bpm': 120}}])
    open_editor(env, page, target)
    page.locator('.drawer .file-tile', has_text='voice_take01').locator('.thumb').click()
    page.locator('.src-panel .scene-tile', has_text='보스 돌진').locator('.thumb').drag_to(page.locator('[data-slot="0-4"]'))
    page.locator('.clip.cut').first.wait_for()
    saved(env, page, target, {'level_db': 0}, '씬을 끌어 놓은 컷')
    select_cut(page)
    play(page)
    page.wait_for_function(f'() => {PLAYING} === 1', timeout=5000)
    stop(page)
    page.locator('.drawer .file-tile', has_text='voice_take01').locator('.thumb').click()
    page.get_by_role('button', name='넣기', exact=True).click()
    page.wait_for_function('() => document.querySelectorAll(".clip.cut").length === 2')
    settle(page)
    cuts = doc(env, target)['cuts']
    check(all(cut.get('audio') == {'level_db': 0} for cut in cuts), f'넣기 단추로 넣은 컷에 원본 소리가 켜지지 않았습니다: {cuts}')


def cut_sound_toggle(env, page, ctx):
    target = voiced_cut(env, ctx, '소리 끄기')
    page.add_init_script(GAIN_SPY_JS)
    open_editor(env, page, target)
    select_cut(page)
    switch = page.get_by_role('switch', name='원본 소리')
    level = page.get_by_role('complementary', name='고른 컷').get_by_label('원본 소리 음량', exact=True)
    check(switch.get_attribute('aria-checked') == 'true', '소리가 든 컷의 원본 소리 스위치가 켜져 있지 않습니다')
    check(abs(heard(page) - 1) < 0.01, '0 dB 컷의 미리보기 음량이 원본 크기가 아닙니다')
    switch.dblclick()
    saved(env, page, target, None, '원본 소리 끄기')
    page.wait_for_selector('.insp [role=switch][aria-checked=false]')
    check(level.is_disabled(), '끈 뒤에도 음량 칸이 열려 있습니다')
    check(page.locator('.toast').count() == 0, f'스위치를 두 번 눌렀더니 알림이 떴습니다: {page.locator(".toast").all_inner_texts()}')
    check(silent(page), '원본 소리를 끈 컷이 재생 중 소리를 냅니다')
    switch.click()
    saved(env, page, target, {'level_db': 0}, '원본 소리 다시 켜기')
    page.wait_for_selector('.insp [role=switch][aria-checked=true]')
    level.fill('-6')
    level.press('Enter')
    saved(env, page, target, {'level_db': -6}, '음량 -6 dB')
    page.wait_for_function(f'() => {LEVEL_JS} === "-6"')
    page.wait_for_timeout(300)
    check(abs(heard(page) - 10 ** (-6 / 20)) < 0.01, '-6 dB가 미리보기 음량에 반영되지 않았습니다')
    page.route('**/api/me', json_route(200, WORKER))
    open_editor(env, page, target)
    select_cut(page)
    check(switch.is_disabled() and level.is_disabled(), '작업자 창에서 원본 소리를 고칠 수 있습니다')
    page.unroute('**/api/me')
    lib = env.library()
    quiet = sound_project(env, ctx, '소리 없는 원본', lib['ready'], [{'op': 'cut.add_from_scene', 'args': {'id': 'c_quiet', 'scene_id': lib['scenes'][1]['id'], 'seq_in': 0}}])
    open_editor(env, page, quiet)
    select_cut(page)
    check(switch.is_disabled() and switch.get_attribute('aria-checked') == 'false', '소리 없는 원본의 스위치가 눌립니다')
    check(silent(page), '소리 없는 원본의 컷이 소리 요소를 재생합니다')
    open_editor(env, page, target)
    select_cut(page)


def voices(env):
    if not hasattr(env, 'voices'):
        sounding(env)
        home = env.dev.project('이어 소리 원본', 'longform', '소리 시험')
        env.voices = [env.seed.media(home, f'voice_cut{index:02d}.mp4', 'sound') for index in range(3)]
    return env.voices


def expect_sound(page, video, on, what):
    muted = video.evaluate('v => v.muted')
    check(muted is not on, f'{what}: 소리가 {"꺼져" if muted else "켜져"} 있습니다')
    check(page.get_by_role('button', name='소리 끄기' if on else '소리 켜기').count() == 1, f'{what}: 소리 단추가 상태와 다릅니다')


def picked(page, name, media):
    page.locator('.drawer .file-tile', has_text=name).locator('.thumb').click()
    page.wait_for_function('id => { const v = document.querySelector(".pv .proxy-stage video"); return v && v.currentSrc.includes(id) && v.readyState >= 2 && !v.paused; }', arg=media['id'], timeout=10000)
    return page.locator('.pv .proxy-stage video')


def scene_detail_video(env, page):
    page.goto(f'{env.dev.url}/library?scope={media_category(env)}&view=scenes')
    page.locator('.scene-grid .scene-tile', has_text='보스 돌진').locator('.thumb').click()
    video = page.locator('.lib-detail .clip-player video')
    video.wait_for()
    return video


def player_sound(env, page, ctx):
    media, _ = sounding(env)
    second = voices(env)[0]
    target = sound_project(env, ctx, '소리 재생기', [media, second], [{'op': 'marker.set_beat_grid', 'args': {'bpm': 120}}])
    open_source(env, page, media)
    page.screenshot(path=str(ctx['out'] / 'player-sound-first-open.png'))
    expect_sound(page, page.locator('.proxy-stage video'), True, '처음 연 원본 재생기')
    open_editor(env, page, target)
    expect_sound(page, picked(page, 'voice_take01', media), True, '왼쪽에서 처음 고른 파일')
    page.get_by_role('button', name='소리 끄기').click()
    expect_sound(page, picked(page, 'voice_cut00', second), False, '끈 뒤 다른 파일')
    open_editor(env, page, target)
    expect_sound(page, picked(page, 'voice_take01', media), False, '끈 뒤 새로고침')
    video = scene_detail_video(env, page)
    expect_sound(page, video, False, '원본 재생기에서 끈 뒤 씬 상세')
    page.get_by_role('button', name='소리 켜기').click()
    expect_sound(page, video, True, '씬 상세에서 켬')
    open_source(env, page, media)
    expect_sound(page, page.locator('.proxy-stage video'), True, '씬 상세에서 켠 뒤 원본 재생기')
    page.get_by_role('button', name='소리 끄기').click()
    page.reload()
    expect_sound(page, scene_detail_video(env, page), False, '끄고 새로고침한 뒤 씬 상세')


def media_category(env):
    return next(c['id'] for c in env.dev.call('GET', '/api/categories') if c['name'] == '소리 시험')


def sound_row(env, page, ctx, name):
    target = voiced_cut(env, ctx, name)
    open_editor(env, page, target)
    select_cut(page)
    return target, page.get_by_role('switch', name='원본 소리'), page.get_by_label('원본 소리 음량', exact=True)


def focus_14(env, page, ctx):
    target, switch, level = sound_row(env, page, ctx, '소리 초점')
    for audio, checked in ((None, 'false'), ({'level_db': 0}, 'true')):
        switch.click()
        saved(env, page, target, audio, '스위치 누르기')
        page.wait_for_selector(f'.insp [role=switch][aria-checked={checked}]')
        check(switch.evaluate(FOCUSED_JS), '스위치를 누른 뒤 초점이 스위치를 떠났습니다')
    level.fill('-6')
    level.press('Enter')
    saved(env, page, target, {'level_db': -6}, '음량 -6 dB')
    check(level.evaluate(FOCUSED_JS), 'Enter로 저장한 뒤 초점이 음량 칸을 떠났습니다')


def space_toggles_playback(page, video, what):
    muted, paused = video.evaluate('v => [v.muted, v.paused]')
    page.keyboard.press('Space')
    page.wait_for_timeout(400)
    after = video.evaluate('v => [v.muted, v.paused]')
    check(after == [muted, not paused], f'{what}: Space가 재생만 바꾸지 않았습니다 [muted, paused] {[muted, paused]} -> {after}')


def click_then_space(page, video, what):
    for pressed, shown in (('소리 끄기', '소리 켜기'), ('소리 켜기', '소리 끄기')):
        page.get_by_role('button', name=pressed).click()
        check(page.get_by_role('button', name=shown).evaluate(FOCUSED_JS), f'{what}: 누른 뒤 초점이 소리 단추를 떠났습니다')
        space_toggles_playback(page, video, what)


def transport_matches(page, video, paused, what):
    page.wait_for_timeout(400)
    got = (video.evaluate('v => v.paused'), page.locator(SOURCE_PLAY).get_attribute('aria-label'))
    check(got == (paused, '재생' if paused else '멈춤'), f'{what}: (video.paused, 재생 단추)가 {got}입니다')


def transport_follows(page, video, what):
    big = page.locator(SOURCE_PLAY)
    video.evaluate('v => { v.currentTime = 0; return v.play(); }')
    transport_matches(page, video, False, f'{what} 재생 시작')
    for paused in (True, False):
        big.click()
        transport_matches(page, video, paused, f'{what} 단추 누름')
        check(big.evaluate(FOCUSED_JS), f'{what}: 누른 뒤 초점이 재생 단추를 떠났습니다')
    big.evaluate('el => el.blur()')
    for paused in (True, False):
        page.keyboard.press('Space')
        transport_matches(page, video, paused, f'{what} Space')
    video.evaluate('v => { v.currentTime = v.duration - 0.2; }')
    page.wait_for_function('v => v.ended', arg=video.element_handle(), timeout=10000)
    transport_matches(page, video, True, f'{what} 끝까지 재생')
    check(page.evaluate(OVERFLOW_JS), f'{what}: 화면이 가로로 넘칩니다')


def space_source_15(env, page, ctx):
    open_source(env, page, sounding(env)[0])
    video = page.locator('.proxy-stage video')
    click_then_space(page, video, '원본 화면')
    transport_follows(page, video, '원본 화면')


def space_monitor_15(env, page, ctx):
    target = voiced_cut(env, ctx, '소리 원본 창')
    open_editor(env, page, target)
    page.locator('.drawer .file-tile', has_text='voice_take01').locator('.thumb').click()
    page.wait_for_function('() => { const v = document.querySelector(".pv .proxy-stage video"); return v && v.readyState >= 2 && !v.paused; }', timeout=10000)
    video = page.locator('.pv .proxy-stage video')
    click_then_space(page, video, '편집기 원본 창')
    transport_follows(page, video, '편집기 원본 창')
    check(len(doc(env, target)['cuts']) == 1, '편집기 원본 창: 소리 단추와 Space가 컷을 넣었습니다')


def transport_resize_18(env, page, ctx):
    open_source(env, page, sounding(env)[0])
    video = page.locator('.proxy-stage video')
    video.evaluate('v => v.play()')
    page.set_viewport_size({'width': 360, 'height': 1000})
    transport_matches(page, video, False, '재생 중 좁힌 원본 화면')
    page.locator(SOURCE_PLAY).click()
    page.set_viewport_size({'width': 1440, 'height': 900})
    transport_matches(page, video, True, '멈춘 뒤 넓힌 원본 화면')
    check(page.evaluate(OVERFLOW_JS), '창 크기를 바꾼 원본 화면이 가로로 넘칩니다')


def tab_15(env, page, ctx):
    target, switch, level = sound_row(env, page, ctx, '소리 Tab')
    page.get_by_label('배속', exact=True).focus()
    page.keyboard.press('Tab')
    check(page.get_by_role('button', name='소리 분리').evaluate(FOCUSED_JS), '배속 다음 Tab이 소리 분리 단추로 가지 않습니다')
    page.keyboard.press('Tab')
    check(switch.evaluate(FOCUSED_JS), '분리 단추 다음 Tab이 스위치로 가지 않습니다')
    page.keyboard.press('Tab')
    check(page.get_by_role('slider', name='원본 소리 음량 조절').evaluate(FOCUSED_JS), '스위치 다음 Tab이 음량 슬라이더로 가지 않습니다')
    page.keyboard.press('Tab')
    check(level.evaluate(FOCUSED_JS), '음량 슬라이더 다음 Tab이 음량 칸으로 가지 않습니다')
    level.fill('-20')
    level.press('Escape')
    check(level.input_value() == '0', f'Esc가 입력을 되돌리지 않았습니다: {level.input_value()}')
    switch.focus()
    page.keyboard.press('Space')
    saved(env, page, target, None, 'Space로 끄기')
    check(page.locator('.transport .ibtn.big').get_attribute('aria-label') == '재생', '스위치의 Space가 재생을 시작했습니다')
    open_source(env, page, sounding(env)[0])
    video = page.locator('.proxy-stage video')
    page.get_by_role('button', name='소리 끄기').focus()
    page.keyboard.press('Enter')
    check(video.evaluate('v => v.muted && v.paused'), '소리 단추의 Enter가 소리만 끄지 않았습니다')
    check(page.get_by_role('button', name='소리 켜기').evaluate(FOCUSED_JS), 'Enter로 소리를 끈 뒤 초점이 단추를 떠났습니다')
    space_toggles_playback(page, video, '소리 단추에 Tab 초점을 둔 원본 화면')


def narrow_16(env, page, ctx):
    target, switch, level = sound_row(env, page, ctx, '소리 좁은 폭')
    if ctx['width'] > 360:
        page.get_by_role('separator', name='편집 속성 크기').focus()
        for _ in range(30):
            page.keyboard.press('ArrowRight')
    level.fill('-59.9')
    level.press('Enter')
    saved(env, page, target, {'level_db': -59.9}, '음량 -59.9 dB')
    switch.scroll_into_view_if_needed()
    check(level.evaluate('el => el.scrollWidth <= el.clientWidth'), f'좁은 속성창에서 음량 값이 잘립니다: {level.evaluate("el => [el.scrollWidth, el.clientWidth]")}')
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), '좁은 폭에서 속성창이나 화면이 가로로 넘칩니다')


def error_17(env, page, ctx):
    target, switch, level = sound_row(env, page, ctx, '소리 저장 실패')
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'probe'}))
    switch.click()
    page.get_by_text('저장하지 못해 되돌렸어요').first.wait_for()
    check(switch.get_attribute('aria-checked') == 'true', '저장에 실패했는데 스위치가 꺼졌습니다')
    level.fill('-9')
    level.press('Enter')
    page.wait_for_function(f'() => {LEVEL_JS} === "0"')
    page.unroute('**/api/projects/*/batch')
    check(doc(env, target)['cuts'][0].get('audio') == {'level_db': 0}, '실패한 저장이 문서를 바꿨습니다')
    switch.click()
    saved(env, page, target, None, '실패 뒤 다시 누르기')


def resize_18(env, page, ctx):
    _, _, level = sound_row(env, page, ctx, '소리 창 크기')
    level.fill('-12')
    for width, height in ((1100, 800), (360, 780), (1440, 900)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(250)
        check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), f'{width} 폭에서 속성창이나 화면이 넘칩니다')
        check(level.input_value() == '-12', f'{width} 폭으로 바꾸자 입력 중이던 음량이 사라졌습니다')


def seconds(value):
    return value['num'] / value['den']


def voiced_run(env, ctx, name, layout):
    media = voices(env)
    ops = [{'op': 'cut.add', 'args': {'id': f'c_run{order}', 'media': media[which]['id'], 'src_in_t': {'num': start, 'den': 25},
            'src_out_t': {'num': start + length, 'den': 25}, 'audio': {'level_db': 0}}} for order, (which, start, length) in enumerate(layout)]
    return sound_project(env, ctx, name, media, ops)


def pump(page, held, until, timeout, what):
    deadline = time.monotonic() + timeout
    while True:
        now = time.monotonic()
        due = [route for at, route in held if at <= now]
        held[:] = [(at, route) for at, route in held if at > now]
        for route in due:
            route.continue_()
        if until(now):
            return
        check(now < deadline, f'{what}: {timeout}초 안에 끝나지 않았습니다')
        page.wait_for_timeout(20)


def settle_media(page, held, wait=3):
    ready = time.monotonic() + wait
    pump(page, held, lambda now: now >= ready, wait + 10, '미디어 미리 받기')


def play_through(env, page, held, target):
    cuts = sorted(doc(env, target)['cuts'], key=lambda cut: cut['seq_in'])
    page.locator('.clip.cut .clip-body').first.click()
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.frame === "0"')
    page.evaluate(RECORD_JS)
    page.get_by_role('button', name='재생').click()
    pump(page, held, lambda _: page.evaluate(FRAME_JS) >= cuts[-1]['seq_out'], 40, '끝까지 재생')
    page.get_by_role('button', name='재생').wait_for()
    return cut_records(cuts, page.evaluate(STOP_RECORD_JS))


def cut_records(cuts, samples):
    records = []
    for cut in cuts:
        start, end = seconds(cut['src_in_t']), seconds(cut['src_out_t'])
        record = {'cut': cut['id'], 'media': cut['media'][-6:], 'src_in': start, 'length': round(end - start, 2), 'sources': [],
                  'played': 0.0, 'audible': 0, 'seeking': 0, 'paused': 0, 'waiting': 0, 'gain': 0.0}
        last = {}
        for sample in samples:
            if not cut['seq_in'] <= sample['frame'] < cut['seq_out']:
                continue
            for audio in sample['audios']:
                if cut['media'] not in audio['src'] or not start - 0.3 <= audio['time'] <= end + 0.3:
                    continue
                record['sources'] = sorted({*record['sources'], parse_qs(urlsplit(audio['src']).query).get('key', [''])[0].rsplit('.', 1)[-1]})
                record['seeking'] += audio['seeking']
                record['paused'] += audio['paused']
                record['waiting'] += audio['ready'] < 3
                if audio['seeking'] or audio['paused'] or audio['gain'] <= 0:
                    last.pop(audio['index'], None)
                    continue
                step = audio['time'] - last.get(audio['index'], audio['time'])
                record['played'] += step if 0 < step <= 0.15 else 0
                record['audible'] += 1
                record['gain'] = max(record['gain'], round(audio['gain'], 3))
                last[audio['index']] = audio['time']
        record['played'] = round(record['played'], 2)
        record['ok'] = record['played'] >= record['length'] / 2 and record['gain'] > 0
        records.append(record)
    return records


def report(ctx, name, records):
    for record in records:
        print(f'{name} {record["cut"]} 길이 {record["length"]}초 in {record["src_in"]}초 진행 {record["played"]}초 gain {record["gain"]} '
              f'표본 audible {record["audible"]} seeking {record["seeking"]} paused {record["paused"]} readyState<3 {record["waiting"]} {"통과" if record["ok"] else "무음"}', flush=True)
    (ctx['out'] / f'{name}.json').write_text(json.dumps(records, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def delayed_sequence(env, page, ctx, name, delay):
    target = voiced_run(env, ctx, name, SEQUENCE_CUTS)
    held = []
    page.add_init_script(GAIN_SPY_JS)
    page.route(lambda url: 'key=proxy%2F' in url, lambda route: held.append((time.monotonic() + delay, route)))
    open_editor(env, page, target)
    settle_media(page, held)
    records = play_through(env, page, held, target)
    report(ctx, name, records)
    quiet = [record['cut'] for record in records if not record['ok']]
    check(not quiet, f'{len(records)}컷 중 {len(quiet)}컷이 소리를 내지 못했습니다: {quiet}')
    return records


def cut_sound_sequence(env, page, ctx):
    delayed_sequence(env, page, ctx, 'cut-sound-sequence', 0.3)


def cut_sound_slow(env, page, ctx):
    records = delayed_sequence(env, page, ctx, 'cut-sound-slow', 1.2)
    heard_from = {source for record in records for source in record['sources']}
    check(heard_from == {'m4a'}, f'컷 소리 요소가 소리 사본이 아닌 주소를 받았습니다: {sorted(heard_from)}')


def cut_sound_retry(env, page, ctx):
    target = voiced_run(env, ctx, '소리 다시 받기', RETRY_CUTS)
    broken = voices(env)[2]['id']
    requests = []

    def fail_twice(route):
        requests.append(route.request.url)
        if len(requests) <= 2:
            route.fulfill(status=403, body='expired')
        else:
            route.continue_()

    page.add_init_script(GAIN_SPY_JS)
    page.add_init_script(TAG_AUDIO_JS)
    page.route(lambda url: broken in url and 'el=audio' in url, fail_twice)
    open_editor(env, page, target)
    settle_media(page, [])
    check(len(requests) == 2, f'미리 받는 동안 그 컷의 소리 요청이 두 번 실패해야 합니다: 요청 {len(requests)}')
    first = play_through(env, page, [], target)
    report(ctx, 'cut-sound-retry-first', first)
    check(len(requests) == 3 and first[RETRY_TARGET]['ok'], f'미리 받다 두 번 실패한 컷이 재생을 누르면 다시 받아 소리를 내야 합니다: 요청 {len(requests)}, {first[RETRY_TARGET]}')
    second = play_through(env, page, [], target)
    report(ctx, 'cut-sound-retry-second', second)
    check(second[RETRY_TARGET]['ok'], f'다시 재생해도 그 컷의 소리가 나지 않습니다: 요청 {len(requests)}, {second[RETRY_TARGET]}')


STATES = [
    ('scene-drop-sound', scene_drop_sound, [1440], ()),
    ('cut-sound-toggle', cut_sound_toggle, [1440, 360], ()),
    ('player-sound', player_sound, [1440], ()),
    ('cut-sound-sequence', cut_sound_sequence, [1440], ()), ('cut-sound-slow', cut_sound_slow, [1440], ()), ('cut-sound-retry', cut_sound_retry, [1440], LOAD_FAILED),
    ('sound-focus-14', focus_14, [1440], ()), ('sound-tab-15', tab_15, [1440], ()), ('sound-narrow-16', narrow_16, [1440, 360], ()),
    ('sound-error-17', error_17, [1440], SAVE_FAILED), ('sound-resize-18', resize_18, [1440], ()),
    ('sound-space-source-15', space_source_15, [1440, 360], ()), ('sound-space-monitor-15', space_monitor_15, [1440, 360], ()),
    ('sound-transport-resize-18', transport_resize_18, [1440], ()),
]
