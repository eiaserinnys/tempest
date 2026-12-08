import time
from fractions import Fraction

from probe_audio import FOCUSED_JS, batch, clip_of, clips, drag, enter, wait_clip
from probe_cells import STACKED
from probe_drag import shot
from probe_editor import open_editor
from probe_media import PEAK_INTERVAL
from probe_strip_scroll import scroll_of, scroll_to
from probe_support import check, json_route

FPS = Fraction(60000, 1001)
QUIET, LOUD = 0.09, 0.9
LOUD_FROM, LOUD_TO = 6, 9
SONG_SECONDS, BELL_SECONDS = 30, 8
SONG = [LOUD if LOUD_FROM <= i * PEAK_INTERVAL < LOUD_TO else QUIET for i in range(round(SONG_SECONDS / PEAK_INTERVAL))]
BELL = [0.8] * round(BELL_SECONDS / PEAK_INTERVAL)
LONG_NAME = 'harbor_chase_theme_final_mix_with_extra_percussion_take_12.wav'
SHORT_NAME = 'bell_roll.wav'
PEAKS_URL = '**/api/media/*/peaks'
PEAKS_FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '파형을 못 받은 모습을 보이려고 일부러 만든 500 응답'},)
LIFTED = ({'rule': 'contrast', 'selector': '.clip.lifted, .clip.lifted *', 'why': '끄는 동안 원래 자리를 흐리게 둔 클립 글자'},)
COLUMNS_JS = '''(id) => {
  const canvas = document.querySelector(`.clip.aud[data-clip="${id}"] canvas`);
  const box = canvas.getBoundingClientRect(); const {width, height} = canvas;
  const data = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  const tall = Array.from({length: width}, (_, x) => { let painted = 0; for (let y = 0; y < height; y++) if (data[(y * width + x) * 4 + 3] > 0) painted++; return painted / height; });
  return {left: box.left - document.querySelector(".tl-canvas").getBoundingClientRect().left, scale: width / box.width, tall};
}'''
REACH_JS = '''(id) => {
  const tl = document.querySelector(".tl"); const clip = document.querySelector(`.clip.aud[data-clip="${id}"]`);
  const view = tl.clientWidth - document.querySelector(".tl-canvas").offsetLeft; const left = tl.getBoundingClientRect().left + tl.clientWidth - view;
  const box = clip.getBoundingClientRect(); const canvas = clip.querySelector("canvas").getBoundingClientRect();
  return {view, width: canvas.width, head: Math.max(0, canvas.left - Math.max(left, box.left + clip.clientLeft)),
          tail: Math.max(0, Math.min(left + view, box.right - clip.clientLeft) - canvas.right)};
}'''
CHIP_JS = '''(id) => {
  const clip = document.querySelector(`.clip.aud[data-clip="${id}"]`); const name = clip.querySelector(".ell"); const tl = document.querySelector(".tl");
  const chip = name.getBoundingClientRect(); const box = clip.getBoundingClientRect(); const lane = document.querySelector(".tl-canvas").getBoundingClientRect().left;
  return {width: chip.width, cap: parseFloat(getComputedStyle(name).getPropertyValue("--tile-w")), cut: name.scrollWidth > name.clientWidth, right: chip.right - lane,
          shownLeft: Math.max(box.left, lane) - lane, shownRight: Math.min(box.right, tl.getBoundingClientRect().left + tl.clientWidth) - lane};
}'''
WIDTHS_JS = '() => [...document.querySelectorAll(".clip.aud canvas")].map((n) => n.getBoundingClientRect().width)'


def frames(seconds):
    return round(seconds * FPS)


def at_frame(clip, source):
    start = Fraction(clip['src_in_t']['num'], clip['src_in_t']['den'])
    return clip['seq_in'] + float((source - start) * FPS)


def project(env, ctx, name):
    return env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '타임라인 파형 시험')


def sound(env, target, name, peaks):
    data = (env.seed.fixtures / 'theme.wav').read_bytes() + time.time_ns().to_bytes(8, 'little')
    return env.seed.media(target, name, 'music', data, peaks=peaks)


def place(clip_id, track, media, start, end, **extra):
    return {'op': 'audio.add_clip', 'args': {'id': clip_id, 'track': track, 'media': media['id'], 'seq_in': frames(start), 'seq_out': frames(end), **extra}}


def stage(env, ctx, name, song=SONG, theme_at=('sfx', 2, 14), bell_at=('music', 0, 12)):
    target = project(env, ctx, name)
    theme = sound(env, target, LONG_NAME, song)
    bell = sound(env, target, SHORT_NAME, BELL)
    batch(env, target, [
        {'op': 'audio.set_track', 'args': {'track': 'sfx', 'kind': 'sfx'}},
        place('a_bell', bell_at[0], bell, *bell_at[1:], fade_in=frames(3)),
        place('a_theme', theme_at[0], theme, *theme_at[1:]),
    ])
    return target, theme


def waved(page, *ids):
    for clip_id in ids:
        clip_of(page, clip_id).locator('canvas').wait_for(timeout=8000)
    page.wait_for_timeout(300)


def opened_wave(env, page, target, zoom=None):
    if zoom:
        page.add_init_script(f'localStorage.setItem("tempest.timeline.zoom", "{zoom}")')
    open_editor(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()


def per_frame(page, clip):
    return clip_of(page, clip['id']).bounding_box()['width'] / (clip['seq_out'] - clip['seq_in'])


def columns(page, clip_id, wanted):
    drawn = page.evaluate(COLUMNS_JS, clip_id)
    return [drawn['left'] + index / drawn['scale'] for index, tall in enumerate(drawn['tall']) if wanted(tall)]


def check_loud_place(env, page, target, what):
    clip = clips(env, target)['a_theme']
    ppf = per_frame(page, clip)
    expected = [at_frame(clip, at) * ppf for at in (LOUD_FROM, LOUD_TO)]
    loud = columns(page, 'a_theme', lambda tall: tall > 0.6)
    check(loud and abs(loud[0] - expected[0]) <= 4 and abs(loud[-1] - expected[1]) <= 4,
          f'{what}: 큰 소리 막대가 소리 나는 자리에 있지 않습니다: 막대 {loud[:1]}~{loud[-1:]}, 기대 {expected}')
    return expected


def check_chip(page, clip_id):
    chip = page.evaluate(CHIP_JS, clip_id)
    check(chip['width'] <= chip['cap'] and chip['cut'], f'{clip_id}: 긴 이름 칩이 상한에서 말줄임으로 끊기지 않았습니다: {chip}')
    return chip


def check_bars_after_chip(page, clip_id):
    chip = check_chip(page, clip_id)
    painted = columns(page, clip_id, lambda tall: tall > 0)
    check(any(chip['right'] <= x <= chip['right'] + 3 for x in painted), f'{clip_id}: 이름 칩 바로 뒤에 막대가 없습니다: 칩 끝 {chip["right"]}')
    return chip


def check_names_only(page, clip_id, name):
    clip = clip_of(page, clip_id)
    check(clip.locator('canvas').count() == 0, f'{clip_id}: 파형이 없어야 하는데 canvas가 있습니다')
    check(clip.inner_text().strip() == name, f'{clip_id}: 이름만 보여야 합니다: {clip.inner_text()!r}')


def shown(env, page, ctx):
    target, _ = stage(env, ctx, '음악과 효과음 파형')
    opened_wave(env, page, target)
    waved(page, 'a_bell', 'a_theme')
    shot(page, ctx, 'timeline')
    check_bars_after_chip(page, 'a_theme')
    check(not page.evaluate(CHIP_JS, 'a_bell')['cut'], '짧은 이름이 말줄임으로 끊겼습니다')
    check_loud_place(env, page, target, '처음 연 타임라인')
    bell = clips(env, target)['a_bell']
    ppf = per_frame(page, bell)
    painted = columns(page, 'a_bell', lambda tall: tall > 0)
    ends = at_frame(bell, BELL_SECONDS) * ppf
    check(painted and abs(painted[-1] - ends) <= 4, f'원본이 끝난 뒤가 비어 있지 않습니다: 마지막 막대 {painted[-1:]}, 원본 끝 {ends}')
    drawn = page.evaluate(COLUMNS_JS, 'a_bell')
    at = lambda seconds: max(drawn['tall'][round((frames(seconds) * ppf - drawn['left']) * drawn['scale']) + step] for step in range(-3, 4))
    check(at(0.75) < at(2) < at(5) and at(0.75) < 0.4 and at(5) > 0.9, f'페이드 인 구간 막대가 줄지 않았습니다: {at(0.75)}, {at(2)}, {at(5)}')


def edit(env, page, ctx):
    target, _ = stage(env, ctx, '밀고 다듬은 파형')
    opened_wave(env, page, target)
    waved(page, 'a_theme')
    before = clips(env, target)['a_theme']
    drag(page, 'a_theme', 160)
    wait_clip(env, page, target, 'a_theme', {'src_in_t': before['src_in_t']}, '밀기 저장')
    for _ in range(40):
        if clips(env, target)['a_theme']['seq_in'] > before['seq_in']:
            break
        page.wait_for_timeout(150)
    moved = clips(env, target)['a_theme']
    check(moved['seq_in'] > before['seq_in'], f'밀기가 저장되지 않았습니다: {moved}')
    page.wait_for_timeout(400)
    check_loud_place(env, page, target, '밀기 뒤')
    shot(page, ctx, 'slid')
    clip_of(page, 'a_theme').click()
    start = moved['seq_in'] + frames(2)
    enter(page, '시작', str(start))
    wait_clip(env, page, target, 'a_theme', {'seq_in': start}, '시작 다듬기')
    page.wait_for_timeout(400)
    after = check_loud_place(env, page, target, '시작 다듬기 뒤')
    ppf = per_frame(page, clips(env, target)['a_theme'])
    kept = at_frame(moved, LOUD_FROM) * ppf
    check(abs(after[0] - kept) <= 2, f'시작을 다듬자 남은 소리의 타임라인 자리가 옮겨 갔습니다: {after[0]} != {kept}')
    shot(page, ctx, 'trimmed')


def pending(env, page, ctx):
    target = project(env, ctx, '파형을 기다리는 클립')
    other = project(env, ctx, '다른 프로젝트의 소리')
    here = sound(env, target, LONG_NAME, 'hold')
    away = sound(env, other, SHORT_NAME, 'hold')
    batch(env, target, [{'op': 'audio.set_track', 'args': {'track': 'sfx', 'kind': 'sfx'}}, place('a_here', 'sfx', here, 0, 12), place('a_away', 'music', away, 0, 8)])
    asked = []
    page.on('response', lambda response: asked.append(response.status) if response.url.endswith('/peaks') else None)
    opened_wave(env, page, target)
    for _ in range(40):
        if len(asked) >= 2:
            break
        page.wait_for_timeout(150)
    page.wait_for_timeout(600)
    check(asked == [202, 202], f'피크를 클립 미디어마다 한 번 묻지 않았습니다: {asked}')
    check_names_only(page, 'a_here', LONG_NAME)
    check_names_only(page, 'a_away', SHORT_NAME)
    waiting = check_chip(page, 'a_here')
    name_left = clip_of(page, 'a_here').locator('.ell').evaluate('el => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().left; }')
    shot(page, ctx, 'waiting')
    page.evaluate('() => { window.sameDocument = true; }')
    env.seed.worker.finish_peaks(here['id'], SONG, env.dev)
    env.seed.worker.finish_peaks(away['id'], BELL, env.dev)
    waved(page, 'a_here', 'a_away')
    check(page.evaluate('() => window.sameDocument === true'), '파형이 새로고침 뒤에 떴습니다')
    now_left = clip_of(page, 'a_here').locator('.ell').evaluate('el => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().left; }')
    check(abs(now_left - name_left) <= 1, f'파형이 뜨며 이름 시작선이 옮겨 갔습니다: {name_left} -> {now_left}')
    ready = check_chip(page, 'a_here')
    check(abs(ready['width'] - waiting['width']) <= 1, f'파형이 뜨며 이름 칩 폭이 바뀌었습니다: {waiting["width"]} -> {ready["width"]}')
    shot(page, ctx, 'ready')


def failed_17(env, page, ctx):
    target = project(env, ctx, '파형을 만들지 못한 클립')
    broken = sound(env, target, LONG_NAME, 'fail')
    fine = sound(env, target, SHORT_NAME, BELL)
    batch(env, target, [{'op': 'audio.set_track', 'args': {'track': 'sfx', 'kind': 'sfx'}}, place('a_broken', 'sfx', broken, 0, 12), place('a_fine', 'music', fine, 0, 8)])
    opened_wave(env, page, target)
    waved(page, 'a_fine')
    check_names_only(page, 'a_broken', LONG_NAME)
    check_chip(page, 'a_broken')
    check(page.locator('.toast, [role=alert]').count() == 0, '파형 실패에 오류 표시가 떴습니다')
    shot(page, ctx, 'failed')
    page.route(PEAKS_URL, json_route(500, {}))
    open_editor(env, page, target)
    page.wait_for_timeout(800)
    check_names_only(page, 'a_fine', SHORT_NAME)
    check(page.locator('.toast, [role=alert]').count() == 0, '피크 조회 실패에 오류 표시가 떴습니다')
    shot(page, ctx, 'refused')
    page.unroute(PEAKS_URL)
    open_editor(env, page, target)
    waved(page, 'a_fine')


def max_zoom(env, page, ctx):
    target, _ = stage(env, ctx, '최대 확대 파형')
    opened_wave(env, page, target, 16)
    waved(page, 'a_theme')
    clip = clips(env, target)['a_theme']
    ppf = per_frame(page, clip)
    view = scroll_of(page)['view']
    start = at_frame(clip, LOUD_FROM) * ppf
    for at in (0, start - 200, clip['seq_out'] * ppf - view / 2):
        scroll_to(page, at)
        page.wait_for_timeout(300)
        widths = page.evaluate(WIDTHS_JS)
        most = view * 3 + 256 + 2 * 3
        check(widths and max(widths) <= most and sum(widths) <= most * 2, f'최대 확대에서 canvas가 화면 수준보다 넓습니다: {widths}, 상한 {most}')
        reach = page.evaluate(REACH_JS, 'a_theme')
        check(reach['head'] <= 3 and reach['tail'] <= 3, f'보이는 구간에 파형이 비었습니다: {reach}')
    scroll_to(page, start - 200)
    page.wait_for_timeout(300)
    loud = columns(page, 'a_theme', lambda tall: tall > 0.6)
    check(loud and abs(loud[0] - start) <= 4, f'최대 확대에서 큰 소리 시작이 어긋납니다: {loud[:1]} != {start}')
    shot(page, ctx, 'max')


def focus_14(env, page, ctx):
    target, _ = stage(env, ctx, '파형 위를 누른 초점')
    opened_wave(env, page, target)
    waved(page, 'a_theme')
    clip = clip_of(page, 'a_theme')
    box = clip.bounding_box()
    point = (box['x'] + box['width'] - 40, box['y'] + box['height'] / 2)
    check(page.evaluate('([x, y]) => document.elementFromPoint(x, y).tagName', list(point)) != 'CANVAS', '파형이 포인터를 가로챕니다')
    page.mouse.click(*point)
    page.get_by_role('complementary', name='고른 소리').wait_for()
    check(clip.get_attribute('aria-pressed') == 'true' and clip.evaluate(FOCUSED_JS), '파형 위를 눌러 클립이 골라지고 초점을 받지 않았습니다')
    before = clips(env, target)['a_theme']['seq_in']
    drag(page, 'a_theme', 120)
    for _ in range(40):
        if clips(env, target)['a_theme']['seq_in'] != before:
            break
        page.wait_for_timeout(150)
    page.wait_for_timeout(300)
    check(clip.evaluate(FOCUSED_JS), '밀어 놓은 뒤 초점이 끈 클립에 없습니다')


def narrow_16(env, page, ctx):
    target, _ = stage(env, ctx, '좁은 폭의 긴 소리 이름과 파형', song=BELL, theme_at=('music', 0, 12), bell_at=('sfx', 2, 14))
    page.set_viewport_size({'width': ctx['width'], 'height': 1600})
    opened_wave(env, page, target)
    waved(page, 'a_theme')
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 페이지가 가로로 넘칩니다')
    label = page.locator('[data-clip="a_theme"]').evaluate('''el => { const name = el.querySelector(".ell").getBoundingClientRect(); const box = el.getBoundingClientRect();
      const canvas = el.querySelector("canvas"); return {inside: name.left >= box.left && name.right <= box.right, height: canvas.getBoundingClientRect().height, bar: el.clientHeight}; }''')
    check(label['inside'] and abs(label['height'] - label['bar']) <= 1, f'좁은 폭에서 이름이 클립을 벗어나거나 파형 높이가 어긋납니다: {label}')
    shot(page, ctx, 'narrow')
    chip = check_bars_after_chip(page, 'a_theme')
    check(chip['shownRight'] - chip['right'] > (chip['shownRight'] - chip['shownLeft']) / 2, f'좁은 폭에서 보이는 클립의 절반 넘게 칩이 덮습니다: {chip}')


def resize_18(env, page, ctx):
    target, _ = stage(env, ctx, '창 크기 바꾼 파형')
    opened_wave(env, page, target, 8)
    waved(page, 'a_theme')
    scroll_to(page, 2000)
    for width in [390, 1440]:
        page.set_viewport_size({'width': width, 'height': 900})
        page.wait_for_timeout(600)
        reach = page.evaluate(REACH_JS, 'a_theme')
        check(reach['head'] <= 3 and reach['tail'] <= 3, f'{width}폭으로 바꾼 뒤 파형이 비었습니다: {reach}')
        check(abs(scroll_of(page)['left'] - 2000) <= 1, f'{width}폭으로 바꾸자 스크롤 위치가 바뀌었습니다: {scroll_of(page)}')


STATES = [
    ('waveform-shown', shown, [1440], ()),
    ('waveform-edit', edit, [1440], LIFTED),
    ('waveform-pending', pending, [1440], ()),
    ('waveform-error-17', failed_17, [1440], PEAKS_FAILED),
    ('waveform-max-zoom', max_zoom, [1440], ()),
    ('waveform-focus-14', focus_14, [1440], LIFTED),
    ('waveform-narrow-16', narrow_16, [360], ()),
    ('waveform-resize-18', resize_18, [1440], ()),
]
STATES = [(name, fn, widths, (*allow, *STACKED)) for name, fn, widths, allow in STATES]
