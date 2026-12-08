import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_library as library  # noqa: E402
from probe_media import Seed  # noqa: E402
from probe_support import ServerProcess, check, json_route  # noqa: E402

WIDTHS = [1440, 360]
THEMES = ['dark']
VOICE = ['대사 01 오늘도 작업실에 오신 걸 환영합니다.wav', '대사 02 첫 장면.wav', '대사 03 반전.wav']
LONG = '대사_04_서소영_마무리_인사_다음_편_예고까지_이어지는_아주_긴_파일_이름_최종_최종_retake07.wav'
MUSIC = '작업실 배경음 루프.wav'
REJECTED = ({'rule': 'console-error', 'selector': 'console', 'why': '저장 실패 안내를 보이려고 일부러 만든 500 응답'},
            {'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 화면 흐름 밖에서 아래 판을 덮는 것은 의도한 겹침'},
            {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})
ROW_JS = '''(panel) => {
  const box = (el) => el.getBoundingClientRect();
  const mid = (b) => b.top + b.height / 2;
  const slides = [...panel.querySelectorAll('.slide')];
  const fields = slides.map((el) => box(el.querySelector('.input')));
  const rails = slides.map((el) => box(el.querySelector('.slider-rail')));
  const labels = [...panel.querySelectorAll('.facts dt')];
  const label = box(labels.find((el) => el.textContent === '음량 맞추기'));
  const sw = box(panel.querySelector('[role=switch] .switch'));
  return { labels: labels.map((el) => el.textContent), rights: fields.map((b) => b.right), widths: fields.map((b) => b.width),
    railLefts: rails.map((b) => b.left), railRights: rails.map((b) => b.right), railWidths: rails.map((b) => b.width),
    switchMid: mid(sw), labelMid: mid(label), switchLeft: sw.left, switchRight: sw.right, labelRight: label.right,
    clipped: slides.map((el) => { const input = el.querySelector('input'); return input.scrollWidth - input.clientWidth; }),
    overflow: panel.scrollWidth - panel.clientWidth, page: document.documentElement.scrollWidth - innerWidth };
}'''
MIN_PANEL = 220


def shorts_set(env, tag):
    target = env.dev.project(f'작업실 숏츠 1편 {tag} {time.time_ns() % 100000}', 'longform', '서소영 작업실')
    theme = (env.seed.fixtures / 'theme.wav').read_bytes()
    names = [*VOICE, LONG, MUSIC]
    media = [env.seed.media(target, name, 'music', theme + b'\0' * (2 * index)) for index, name in enumerate(names)]
    ops = [{'op': 'project.set_sequence', 'args': {'w': 1080, 'h': 1920}},
           {'op': 'audio.set_track', 'args': {'track': 'voice', 'kind': 'narration'}}]
    ops += [{'op': 'audio.add_clip', 'args': {'id': f'v{index}', 'track': 'voice', 'media': media[index]['id'], 'seq_in': index * 300, 'seq_out': index * 300 + 270}}
            for index in range(len(names) - 1)]
    ops.append({'op': 'audio.add_clip', 'args': {'id': 'bgm', 'track': 'music', 'media': media[-1]['id'], 'seq_in': 0, 'seq_out': 1200, 'level_db': -3, 'target_lufs': -33, 'fade_in': 48, 'fade_out': 21}})
    batch(env, target, ops)
    return target


def batch(env, target, ops):
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'target-{time.time_ns()}', 'ops': ops})


def stored(env, target, clip_id):
    clips = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['audio']['clips']
    return next(clip for clip in clips if clip['id'] == clip_id).get('target_lufs')


def wait_stored(env, page, target, clip_id, expected):
    for _ in range(60):
        if stored(env, target, clip_id) == expected:
            page.wait_for_function('() => !document.querySelector(".saved").textContent.includes("저장 중")')
            return
        page.wait_for_timeout(150)
    raise AssertionError(f'저장된 목표 음량이 {expected}가 아닙니다: {stored(env, target, clip_id)}')


def open_clip(env, page, target, clip_id):
    page.set_default_timeout(15000)
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.tl-canvas').wait_for()
    page.locator(f'.clip.aud[data-clip="{clip_id}"]').click()
    panel = page.get_by_role('complementary', name='고른 소리')
    panel.wait_for()
    return panel


def parts(panel):
    return (panel.get_by_role('switch', name='음량 맞추기', exact=True), panel.get_by_role('textbox', name='목표 음량', exact=True),
            panel.get_by_role('slider', name='목표 음량 조절'))


def focused(locator):
    return locator.evaluate('el => el === document.activeElement')


def check_shown(panel, on, value, what):
    switch, field, slider = parts(panel)
    check(switch.get_attribute('aria-checked') == ('true' if on else 'false'), f'{what}: 스위치 상태가 다릅니다')
    check(field.input_value() == value, f'{what}: 목표 칸이 {value}가 아닙니다: {field.input_value()}')
    check(field.is_disabled() != on, f'{what}: 목표 칸의 비활성 상태가 다릅니다')
    check((slider.get_attribute('aria-disabled') == 'true') != on, f'{what}: 목표 슬라이더의 비활성 상태가 다릅니다')
    unit = panel.locator('.slide').last.locator('.meta')
    check(unit.count() == (1 if on else 0), f'{what}: 단위 표시가 상태와 다릅니다')


def spread(values):
    return max(values) - min(values)


def check_row(panel, what):
    info = panel.evaluate(ROW_JS)
    labels = info['labels']
    at = labels.index('음량')
    check(labels[at + 1:at + 3] == ['음량 맞추기', '목표 음량'], f'{what}: 「음량」 아래가 「음량 맞추기」, 「목표 음량」 순서가 아닙니다: {labels}')
    check(len(info['railWidths']) == 4, f'{what}: 슬라이더가 넷이 아닙니다: {info}')
    for key, name in (('railLefts', '레일 시작선'), ('railRights', '레일 끝선'), ('railWidths', '레일 폭'), ('rights', '숫자 칸 끝선'), ('widths', '숫자 칸 폭')):
        check(spread(info[key]) <= 1, f'{what}: {name}이 줄마다 다릅니다: {info[key]}')
    check(abs(info['switchRight'] - info['rights'][-1]) <= 1, f'{what}: 스위치 끝선이 숫자 칸 끝선과 다릅니다: {info}')
    check(abs(info['switchMid'] - info['labelMid']) <= 1 and info['switchLeft'] >= info['labelRight'] - 0.5, f'{what}: 스위치가 이름표와 한 줄이 아닙니다: {info}')
    check(max(info['clipped']) <= 0 and info['overflow'] <= 0 and info['page'] <= 0, f'{what}: 잘리거나 가로로 넘칩니다: {info}')


def check_whole(field, value, what):
    check(field.input_value() == value, f'{what}: 목표 칸이 {value}가 아닙니다: {field.input_value()}')
    hidden = field.evaluate('el => el.scrollWidth - el.clientWidth')
    check(hidden <= 0, f'{what}: 목표 칸이 {value}의 끝을 {hidden}px 자릅니다')


def drag_to(page, slider, start, stop):
    rail = slider.locator('.slider-rail').bounding_box()
    y = rail['y'] + rail['height'] / 2
    page.mouse.move(rail['x'] + rail['width'] * start, y)
    page.mouse.down()
    page.mouse.move(rail['x'] + rail['width'] * stop, y, steps=5)
    page.mouse.up()


def target_off(env, page, ctx):
    panel = open_clip(env, page, shorts_set(env, '목표 없음'), 'v0')
    check_shown(panel, False, '–', '목표 없음')
    check_row(panel, '목표 없음')
    return panel


def target_on(env, page, ctx):
    target = shorts_set(env, '켜고 바꾸고 끄기')
    panel = open_clip(env, page, target, 'v0')
    switch, field, slider = parts(panel)
    switch.click()
    check_shown(panel, True, '-16', '켠 뒤')
    wait_stored(env, page, target, 'v0', -16)
    check(focused(switch), '켠 뒤 초점이 스위치에 없습니다')
    field.fill('-18.5')
    field.press('Enter')
    wait_stored(env, page, target, 'v0', -18.5)
    check(focused(field), 'Enter 뒤 초점이 목표 칸에 없습니다')
    rail = slider.locator('.slider-rail').bounding_box()
    y = rail['y'] + rail['height'] / 2
    page.mouse.move(rail['x'] + rail['width'] * 0.5, y)
    page.mouse.down()
    page.mouse.move(rail['x'] + rail['width'], y, steps=4)
    check(field.input_value() == '0', f'끄는 중 목표 칸이 따라오지 않습니다: {field.input_value()}')
    check(stored(env, target, 'v0') == -18.5, '손을 놓기 전에 저장했습니다')
    page.mouse.up()
    wait_stored(env, page, target, 'v0', 0)
    slider.dblclick()
    wait_stored(env, page, target, 'v0', -16)
    switch.click()
    check_shown(panel, False, '–', '끈 뒤')
    check(focused(switch), '끈 뒤 초점이 스위치에 없습니다')
    wait_stored(env, page, target, 'v0', None)
    switch.click()
    wait_stored(env, page, target, 'v0', -16)
    check_row(panel, '다시 켠 뒤')
    return panel


def target_keys(env, page, ctx):
    target = shorts_set(env, '키보드')
    panel = open_clip(env, page, target, 'v0')
    switch, field, slider = parts(panel)
    level = panel.get_by_role('textbox', name='음량', exact=True)
    level.focus()
    page.keyboard.press('Tab')
    check(focused(switch), '음량 칸 다음 Tab이 스위치로 가지 않습니다')
    page.keyboard.press('Tab')
    check(not panel.evaluate('el => el.contains(document.activeElement) && !!document.activeElement.closest(".slide")'), '꺼진 목표 슬라이더나 칸에 초점이 들어갑니다')
    switch.focus()
    page.keyboard.press('Space')
    wait_stored(env, page, target, 'v0', -16)
    page.keyboard.press('Tab')
    check(focused(slider), '스위치 다음 Tab이 목표 슬라이더로 가지 않습니다')
    page.keyboard.press('ArrowRight')
    wait_stored(env, page, target, 'v0', -15)
    page.keyboard.press('Tab')
    check(focused(field), '슬라이더 다음 Tab이 목표 칸으로 가지 않습니다')
    field.fill('-40')
    page.keyboard.press('Escape')
    check(field.input_value() == '-15' and stored(env, target, 'v0') == -15, f'Esc가 친 값을 되돌리지 않습니다: {field.input_value()}')
    check(panel.is_visible(), 'Esc가 속성창을 닫았습니다')
    field.fill('5')
    field.press('Enter')
    wait_stored(env, page, target, 'v0', 0)
    check(field.input_value() == '0', f'범위 밖 값이 0으로 맞춰지지 않습니다: {field.input_value()}')
    return panel


def target_long_name(env, page, ctx):
    panel = open_clip(env, page, shorts_set(env, '긴 이름'), 'v3')
    switch = parts(panel)[0]
    switch.click()
    check_row(panel, '긴 이름')
    return panel


def target_bgm(env, page, ctx):
    panel = open_clip(env, page, shorts_set(env, '배경음'), 'bgm')
    check_shown(panel, True, '-33', '배경음')
    check_row(panel, '배경음')
    page.evaluate('() => window.scrollTo(0, 0)')


def target_slow(env, page, ctx):
    target = shorts_set(env, '느린 저장')
    panel = open_clip(env, page, target, 'v0')
    held = []
    page.route('**/api/projects/*/batch', lambda route: held.append(route))
    switch = parts(panel)[0]
    switch.click()
    check_shown(panel, True, '-16', '응답 전')
    check(stored(env, target, 'v0') is None and len(held) == 1, '응답을 붙잡지 못했습니다')
    switch.click()
    check_shown(panel, False, '–', '응답 전 다시 끔')
    switch.click()
    check_shown(panel, True, '-16', '응답 전 다시 켬')
    held[0].continue_()
    page.unroute('**/api/projects/*/batch')
    wait_stored(env, page, target, 'v0', -16)
    page.wait_for_timeout(500)
    check_shown(panel, True, '-16', '확정 뒤')
    return panel


def target_failed(env, page, ctx):
    target = shorts_set(env, '저장 실패')
    panel = open_clip(env, page, target, 'v0')
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'boom'}))
    switch = parts(panel)[0]
    switch.click()
    page.get_by_text('저장하지 못해 되돌렸어요').wait_for()
    check_shown(panel, False, '–', '실패 뒤')
    check(stored(env, target, 'v0') is None, '실패했는데 저장됐습니다')
    page.unroute('**/api/projects/*/batch')
    switch.click()
    wait_stored(env, page, target, 'v0', -16)
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'boom'}))
    switch.click()
    page.get_by_text('저장하지 못해 되돌렸어요').wait_for()
    check_shown(panel, True, '-16', '끄기 실패 뒤')
    page.evaluate('() => window.scrollTo(0, 0)')


def target_resize(env, page, ctx):
    panel = open_clip(env, page, shorts_set(env, '창 크기'), 'bgm')
    field = parts(panel)[1]
    field.fill('-30')
    for width in (1025, 360, 1440):
        page.set_viewport_size({'width': width, 'height': 900})
        page.wait_for_timeout(300)
        check(field.input_value() == '-30', f'{width} 폭에서 치던 값이 사라졌습니다: {field.input_value()}')
        check(focused(field), f'{width} 폭에서 초점이 사라졌습니다')
        check_row(panel, f'{width} 폭')
    field.press('Escape')
    return panel


def target_decimal(env, page, ctx):
    target = shorts_set(env, '소수 값')
    batch(env, target, [{'op': 'audio.update_clip', 'target_id': 'bgm', 'args': {'target_lufs': -69.9, 'level_db': -59.5}}])
    panel = open_clip(env, page, target, 'bgm')
    field = panel.get_by_role('textbox', name='목표 음량', exact=True)
    slider = panel.get_by_role('slider', name='목표 음량 조절')
    check_whole(field, '-69.9', '초점 없이')
    field.click()
    check_whole(field, '-69.9', '초점')
    field.press('Escape')
    drag_to(page, slider, 0.6, 0.33)
    value = field.input_value()
    check('.' in value, f'끌어서 소수 값을 만들지 못했습니다: {value}')
    wait_stored(env, page, target, 'bgm', float(value))
    check_whole(field, value, '끌어 만든 값')
    field.fill('-18.5')
    field.press('Enter')
    wait_stored(env, page, target, 'bgm', -18.5)
    check_whole(field, '-18.5', 'Enter 뒤')
    field.fill('-69.9')
    field.press('Enter')
    wait_stored(env, page, target, 'bgm', -69.9)
    check_row(panel, '가장 긴 값')
    return panel


def target_min(env, page, ctx):
    page.add_init_script(f"localStorage.setItem('tempest:split:editor:right', '{MIN_PANEL}')")
    target = shorts_set(env, '최소 폭')
    batch(env, target, [{'op': 'audio.update_clip', 'target_id': 'bgm', 'args': {'target_lufs': -69.9, 'level_db': -59.5}}])
    panel = open_clip(env, page, target, 'bgm')
    check(round(panel.bounding_box()['width']) == MIN_PANEL, f'속성창이 최소 폭이 아닙니다: {panel.bounding_box()["width"]}')
    check_row(panel, '최소 폭 켜짐')
    parts(panel)[0].click()
    wait_stored(env, page, target, 'bgm', None)
    check_shown(panel, False, '–', '최소 폭 끔')
    check_row(panel, '최소 폭 꺼짐')
    page.mouse.move(0, 0)
    return panel


def scenario(probe):
    server = ServerProcess()
    google = ServerProcess('google', server)
    probe.servers.extend([google, server])
    env = library.Env(server, google, Seed(server, google), probe.servers)
    probe.context_options(locale='ko-KR', reduced_motion='reduce')

    def state(name, fn, widths=WIDTHS, allow=()):
        probe.state(name, lambda page, ctx: fn(env, page, ctx), widths=widths, themes=THEMES, allow=allow)

    state('target-off', target_off, widths=[1440, 1025, 360])
    state('target-bgm', target_bgm, widths=[1440, 360])
    state('target-on-focus', target_on)
    state('target-keys', target_keys)
    state('target-long-name', target_long_name, widths=[1025, 360])
    state('target-slow-save', target_slow)
    state('target-save-failed', target_failed, allow=REJECTED)
    state('target-resize', target_resize, widths=[1440])
    state('target-decimal', target_decimal, widths=[1440, 1025, 360])
    state('target-min-panel', target_min, widths=[1440])
