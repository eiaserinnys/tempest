import math
import time
from fractions import Fraction

from probe_audio import FOCUSED_JS, batch, clip_of, clips
from probe_cells import STACKED
from probe_drag import shot
from probe_editor import doc, open_editor, select_cut, settle
from probe_inspector import INSPECTOR_FIT_JS, OVERFLOW_JS
from probe_media import PEAK_INTERVAL, label_scenes
from probe_sound import SAVE_FAILED
from probe_support import check, json_route

CELL, SHORT_CELL = 132, 30
SHORT_ZOOMS = {1440: (1, 1.2, 1.4, 1.6), 360: (1, 0.4)}
PEAKS = [round(abs(math.sin(i * 0.37)) * (0.9 if (i // 11) % 2 else 0.35) + 0.05, 3) for i in range(round(12 / PEAK_INTERVAL))]
VOICE = 'voice_take01_boss_arena_dialogue_final_mix.mp4'
IMPORTED = 'a_prproj_probe'
LONG_NAME = 'voice_take01_boss_arena_dialogue_final_mix 보스 아레나 돌진 컷'
LATE_FRAMES = 3
ON, OFF = '원본 소리 켜짐', '원본 소리 꺼짐'
TOAST = '저장하지 못해 되돌렸어요'
CUTS = [('c_on', 'voice', 1, CELL, {'level_db': 0}), ('c_off', 'voice', 2, CELL, None), ('c_import', 'voice', 3, CELL, None),
        ('c_low', 'voice', 0, CELL, {'level_db': -6}), ('c_silent', 'silent', 1, CELL, None), ('c_short', 'voice', 4, SHORT_CELL, {'level_db': 0})]
SHOWN = {'c_on': ON, 'c_off': OFF, 'c_import': None, 'c_low': ON, 'c_silent': None}
MARKS_JS = '''() => [...document.querySelectorAll('.clip.cut')].map((cut) => {
  const box = (el) => el && el.getClientRects().length ? el.getBoundingClientRect() : null;
  const hit = (a, b) => !!a && !!b && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const own = cut.getBoundingClientRect(); const mark = cut.querySelector('.cut-sound'); const at = box(mark);
  const canvas = cut.querySelector('canvas');
  const name = cut.querySelector('.clip-t'); const style = getComputedStyle(name);
  const title = box(name); const length = box(cut.querySelector('.clip-d')); const icon = box(mark?.querySelector('svg'));
  return {level: !at || (!!length && Math.abs(at.top - length.top) <= 0.5 && Math.abs(at.bottom - length.bottom) <= 0.5),
          under: !at || !title || at.top >= title.bottom - 0.5,
          centred: !at || (!!icon && Math.abs((icon.top + icon.bottom) - (at.top + at.bottom)) <= 1),
          cutOff: name.scrollWidth > name.clientWidth,
          elided: style.display === 'none' || (style.display === 'block' && style.textOverflow === 'ellipsis' && style.overflowX === 'hidden'),
          id: cut.dataset.cut, width: own.width, label: mark?.getAttribute('aria-label') ?? null, seen: !!at, wave: !!box(canvas),
          covers: hit(at, box(cut.querySelector('.clip-t'))) || hit(at, box(cut.querySelector('.clip-d'))),
          inside: !at || (at.left >= own.left - 0.5 && at.right <= own.right + 0.5 && at.top >= own.top - 0.5 && at.bottom <= own.bottom + 0.5),
          low: !box(canvas) || (canvas.getBoundingClientRect().top >= own.top + own.height * 0.4 && canvas.getBoundingClientRect().bottom <= own.bottom + 0.5)};
})'''
CHIPS_JS = '''() => { const pen = document.createElement('canvas').getContext('2d');
  return [...document.querySelectorAll('.clip.cut')].flatMap((cut) => ['.clip-t', '.clip-d'].map((part) => {
    const chip = cut.querySelector(part); const style = getComputedStyle(chip); pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const inner = chip.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const need = pen.measureText(`${chip.textContent.slice(0, 1)}…`).width;
    const shown = chip.getClientRects().length > 0;
    return {id: cut.dataset.cut, part, shown, inner, need, whole: !shown || inner >= need - 0.5};
  })); }'''
PAINTED_JS = '''(id) => { const canvas = document.querySelector(`.clip.cut[data-cut="${id}"] canvas`);
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  return data.filter((value, i) => i % 4 === 3 && value > 0).length; }'''


def stage(env, ctx, name, peaks=PEAKS):
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '컷 소리 시험')
    voice = env.seed.media(target, VOICE, 'sound', peaks=peaks)
    silent = env.seed.media(target, 'town_walk_A_01.mp4')
    scenes = {'voice': label_scenes(env.dev, voice), 'silent': label_scenes(env.dev, silent)}
    ops, start = [], 0
    for cut_id, source, scene, frames, audio in CUTS:
        ops.append({'op': 'cell.add', 'args': {'id': f'k_{cut_id}', 'track': 1, 'seq_in': start, 'seq_out': start + frames}})
        ops.append({'op': 'cut.add_from_scene', 'args': {'id': cut_id, 'scene_id': scenes[source][scene]['id'], 'cell_id': f'k_{cut_id}', 'audio': audio}})
        start += frames
    batch(env, target, ops)
    cut = cut_of(env, target, 'c_import')
    fps = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['sequence']['fps']
    start = Fraction(cut['src_in_t']['num'], cut['src_in_t']['den']) + Fraction(LATE_FRAMES * fps['den'], fps['num'])
    batch(env, target, [
        {'op': 'audio.add_track', 'args': {'track': 'A1'}},
        {'op': 'audio.add_clip', 'args': {'id': IMPORTED, 'track': 'A1', 'media': voice['id'], 'seq_in': cut['seq_in'], 'seq_out': cut['seq_out'], 'src_in_t': {'num': start.numerator, 'den': start.denominator}, 'level_db': -6}},
    ])
    if peaks != 'hold':
        env.dev.call('GET', f'/api/media/{voice["id"]}/peaks')
        env.seed.worker.drain()
    return target, voice


def cut_of(env, target, cut_id):
    return next(cut for cut in doc(env, target)['cuts'] if cut['id'] == cut_id)


def body(page, cut_id):
    return page.locator(f'.clip.cut[data-cut="{cut_id}"] .clip-body')


def marks(page):
    return {found['id']: found for found in page.evaluate(MARKS_JS)}


def check_marks(page, what, expected=SHOWN):
    found = marks(page)
    for cut_id, label in expected.items():
        check(found[cut_id]['label'] == label, f'{what}: {cut_id}의 소리 표시가 {found[cut_id]["label"]}입니다({label}이어야 합니다)')
        check(found[cut_id]['seen'] == bool(label), f'{what}: {cut_id}의 표시가 보이는 상태가 다릅니다: {found[cut_id]}')
    for mark in found.values():
        check(not mark['covers'], f'{what}: 소리 표시가 이름이나 길이 글자를 가립니다: {mark}')
        check(mark['inside'] and mark['low'], f'{what}: 소리 표시나 파형이 컷 아래쪽 자리를 벗어납니다: {mark}')


def waved(page, *ids):
    for cut_id in ids:
        page.locator(f'.clip.cut[data-cut="{cut_id}"] canvas').wait_for(timeout=10000)
    page.wait_for_timeout(300)


def opened(env, page, target, zoom=None):
    if zoom:
        page.add_init_script(f'localStorage.setItem("tempest.timeline.zoom", "{zoom}")')
    open_editor(env, page, target)
    page.locator('.clip.cut .cut-sound, .clip.cut .clip-body').first.wait_for()
    page.locator('.tl').scroll_into_view_if_needed()


def picked(env, page, ctx, name, cut_id='c_on'):
    target, voice = stage(env, ctx, name)
    opened(env, page, target)
    body(page, cut_id).click()
    page.get_by_role('complementary', name='고른 컷').wait_for()
    return target, voice


def controls(page):
    return (page.get_by_role('button', name='소리 분리'), page.get_by_role('switch', name='원본 소리'),
            page.get_by_role('slider', name='원본 소리 음량 조절'), page.get_by_label('원본 소리 음량', exact=True))


def split_clips(env, target):
    return [clip for clip_id, clip in clips(env, target).items() if clip_id != IMPORTED]


def wait_split(env, page, target):
    for _ in range(40):
        made = split_clips(env, target)
        if made and cut_of(env, target, 'c_on')['audio'] is None:
            return made[0]
        page.wait_for_timeout(150)
    raise AssertionError(f'분리가 저장되지 않았습니다: {doc(env, target)["audio"]}')


def hold_batches(page):
    held = []
    page.route('**/api/projects/*/batch', lambda route: held.append(route))
    return held


def release(page, held):
    check(held, '저장 요청이 붙잡히지 않았습니다')
    for route in held:
        route.continue_()
    page.unroute('**/api/projects/*/batch')


def wave(env, page, ctx):
    asked = []
    page.on('request', lambda request: asked.append(request.url) if request.url.endswith('/peaks') else None)
    target, voice = stage(env, ctx, '켜진 컷과 꺼진 컷')
    opened(env, page, target)
    page.wait_for_timeout(800)
    shot(page, ctx, 'timeline')
    waved(page, 'c_on', 'c_low')
    check_marks(page, '처음 연 타임라인')
    found = marks(page)
    check([found[cut_id]['wave'] for cut_id in SHOWN] == [True, False, False, True, False], f'켜진 컷에만 파형이 있어야 합니다: {found}')
    check(not found['c_short']['seen'], f'좁은 컷에서 소리 표시가 숨지 않았습니다: {found["c_short"]}')
    check(page.evaluate(PAINTED_JS, 'c_on') > 0, '켜진 컷의 파형이 비어 있습니다')
    check(len([url for url in asked if voice['id'] in url]) == 1, f'원본 하나의 피크를 한 번만 묻지 않았습니다: {asked}')
    box = body(page, 'c_on').bounding_box()
    page.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] - 8)
    page.get_by_role('complementary', name='고른 컷').wait_for()
    check(body(page, 'c_on').get_attribute('aria-pressed') == 'true', '파형 위를 눌렀는데 컷이 골라지지 않았습니다')


def pending(env, page, ctx):
    target, voice = stage(env, ctx, '파형을 기다리는 컷', peaks='hold')
    opened(env, page, target)
    page.locator('.clip.cut[data-cut="c_on"] .cut-sound').wait_for()
    page.wait_for_timeout(600)
    shot(page, ctx, 'waiting')
    check_marks(page, '피크를 기다리는 동안')
    check(page.locator('.clip.cut canvas').count() == 0, '피크가 오기 전에 컷 파형이 있습니다')
    env.seed.worker.drain()
    env.seed.worker.finish_peaks(voice['id'], PEAKS, env.dev)
    waved(page, 'c_on', 'c_low')
    check_marks(page, '피크가 온 뒤')
    shot(page, ctx, 'ready')


def off(env, page, ctx):
    target, _ = picked(env, page, ctx, '소리를 끈 컷')
    waved(page, 'c_on')
    _, switch, _, _ = controls(page)
    held = hold_batches(page)
    switch.click()
    page.locator('.clip.cut[data-cut="c_on"] .cut-sound[aria-label="원본 소리 꺼짐"]').wait_for(timeout=2000)
    check(page.locator('.clip.cut[data-cut="c_on"] canvas').count() == 0, '끈 컷에 파형이 남았습니다')
    check(page.get_by_role('button', name='소리 분리').count() == 0, '끈 컷에 분리 단추가 있습니다')
    release(page, held)
    settle(page)
    check(cut_of(env, target, 'c_on')['audio'] is None, '끄기가 저장되지 않았습니다')
    check_marks(page, '끈 뒤', {**SHOWN, 'c_on': OFF})
    shot(page, ctx, 'off')
    for cut_id in ('c_import', 'c_silent'):
        body(page, cut_id).click()
        check(page.get_by_role('button', name='소리 분리').count() == 0, f'{cut_id}: 분리할 소리가 없는데 분리 단추가 있습니다')


def split(env, page, ctx):
    target, _ = picked(env, page, ctx, '소리 분리')
    waved(page, 'c_on')
    button, switch, slider, level = controls(page)
    shot(page, ctx, 'before')
    held = hold_batches(page)
    button.click()
    page.locator(f'.clip.aud:not([data-clip="{IMPORTED}"])').wait_for(timeout=2000)
    check(switch.count() == 0 and button.count() == 0, '분리한 직후 원본 소리 줄이 남았습니다')
    release(page, held)
    made = wait_split(env, page, target)
    settle(page)
    cut = cut_of(env, target, 'c_on')
    same = {key: made[key] for key in ('seq_in', 'seq_out', 'src_in_t', 'atempo', 'level_db', 'track')}
    check(same == {'seq_in': cut['seq_in'], 'seq_out': cut['seq_out'], 'src_in_t': cut['src_in_t'], 'atempo': cut['speed'], 'level_db': 0, 'track': 'A1'},
          f'분리한 클립이 컷 값과 다르거나 빈 효과음 줄에 놓이지 않았습니다: {same}')
    clip_of(page, made['id']).locator('canvas').wait_for()
    check(body(page, 'c_on').get_attribute('aria-pressed') == 'true', '분리 뒤 선택이 컷을 떠났습니다')
    check(slider.is_enabled() and level.is_enabled() and level.input_value() == '0', '분리 뒤 동기 음량 줄이 열려 있지 않습니다')
    check_marks(page, '분리 뒤', {**SHOWN, 'c_on': None})
    shot(page, ctx, 'after')
    level.fill('-9')
    level.press('Enter')
    for _ in range(40):
        if clips(env, target)[made['id']]['level_db'] == -9:
            break
        page.wait_for_timeout(150)
    check(clips(env, target)[made['id']]['level_db'] == -9, '분리 뒤 음량이 새 클립에 저장되지 않았습니다')
    body(page, 'c_low').click()
    page.get_by_role('button', name='소리 분리').click()
    body(page, 'c_on').click()
    settle(page)
    check(len(split_clips(env, target)) == 2 and cut_of(env, target, 'c_low')['audio'] is None, '둘째 컷을 분리하지 못했습니다')


def replace(env, page, ctx):
    target, voice = stage(env, ctx, '가져온 컷 바꾸기')
    opened(env, page, target)
    clip_of(page, IMPORTED).wait_for()
    page.locator('.drawer .file-tile', has_text='voice_take01').locator('.thumb').click()
    tile = page.locator('.src-panel .scene-tile', has_text='쓰러짐').locator('.thumb')
    tile.wait_for()
    shot(page, ctx, 'before')
    held = hold_batches(page)
    tile.drag_to(page.locator('.clip.cut[data-cut="c_import"]'))
    clip_of(page, IMPORTED).wait_for(state='detached', timeout=2000)
    release(page, held)
    settle(page)
    stored = doc(env, target)
    fresh = next(cut for cut in stored['cuts'] if cut['cell_id'] == 'k_c_import')
    check(fresh['id'] != 'c_import' and fresh['audio'] == {'level_db': -6}, f'새 컷이 옛 클립 음량을 잇지 않았습니다: {fresh}')
    check(stored['audio']['clips'] == [], f'옛 컷만의 동기 클립이 남았습니다: {stored["audio"]["clips"]}')
    waved(page, fresh['id'])
    check_marks(page, '바꾼 뒤', {'c_on': ON, 'c_off': OFF, fresh['id']: ON})
    shot(page, ctx, 'after')


def over(env, target, cut_id):
    cut = cut_of(env, target, cut_id)
    batch(env, target, [{'op': 'cell.add', 'args': {'id': f'k_over_{cut_id}', 'track': 2, 'seq_in': cut['seq_in'], 'seq_out': cut['seq_out']}}])
    return f'k_over_{cut_id}'


def filled(env, page, target, cell_id):
    settle(page)
    found = next(cut for cut in doc(env, target)['cuts'] if cut['cell_id'] == cell_id)
    check(found['audio'] == {'level_db': 0}, f'덮어 넣은 컷이 원본 소리 기본값이 아닙니다: {found}')
    return found


def cover(env, page, ctx):
    target, _ = stage(env, ctx, '위 트랙에 덮어 넣기')
    above_import, above_on = over(env, target, 'c_import'), over(env, target, 'c_on')
    opened(env, page, target)
    clip_of(page, IMPORTED).wait_for()
    page.locator('.drawer .file-tile', has_text='voice_take01').locator('.thumb').click()
    tile = page.locator('.src-panel .scene-tile', has_text='쓰러짐').locator('.thumb')
    tile.wait_for()
    shot(page, ctx, 'before')
    held = hold_batches(page)
    tile.drag_to(page.locator(f'[data-cell="{above_import}"]'))
    clip_of(page, IMPORTED).wait_for(state='detached', timeout=2000)
    release(page, held)
    fresh = filled(env, page, target, above_import)
    check(doc(env, target)['audio']['clips'] == [], f'덮인 컷의 소리 클립이 남았습니다: {doc(env, target)["audio"]["clips"]}')
    check_marks(page, '끌어 덮은 뒤', {'c_import': OFF, 'c_on': ON, fresh['id']: ON})
    page.locator(f'[data-cell="{above_on}"] .cell-body').click(position={'x': 12, 'y': 12})
    page.locator('.drawer .file-tile', has_text='voice_take01').locator('.thumb').click()
    page.locator('.src-panel .scene-tile', has_text='방패 막기').locator('.thumb').click()
    page.get_by_role('button', name='넣기', exact=True).click()
    page.locator(f'[data-cell="{above_on}"]').wait_for(state='detached')
    second = filled(env, page, target, above_on)
    check(cut_of(env, target, 'c_on')['audio'] is None, '넣기 단추로 덮은 컷의 원본 소리가 켜져 있습니다')
    check(cut_of(env, target, 'c_low')['audio'] == {'level_db': -6}, '덮이지 않은 컷의 소리가 바뀌었습니다')
    waved(page, fresh['id'], second['id'])
    check_marks(page, '넣기로 덮은 뒤', {'c_on': OFF, 'c_import': OFF, 'c_low': ON, second['id']: ON})
    shot(page, ctx, 'after')


def focus_14(env, page, ctx):
    target, _ = picked(env, page, ctx, '분리 초점')
    button, _, slider, _ = controls(page)
    button.click()
    wait_split(env, page, target)
    settle(page)
    check(slider.evaluate(FOCUSED_JS), '분리 단추를 누른 뒤 초점이 음량 슬라이더에 없습니다')
    shot(page, ctx, 'pointer')
    body(page, 'c_low').click()
    page.get_by_role('button', name='소리 분리').focus()
    page.keyboard.press('Enter')
    page.get_by_role('button', name='소리 분리').wait_for(state='detached')
    check(slider.evaluate(FOCUSED_JS), 'Enter로 분리한 뒤 초점이 음량 슬라이더에 없습니다')


def tab_15(env, page, ctx):
    target, _ = picked(env, page, ctx, '분리 Tab')
    button, switch, slider, level = controls(page)
    page.get_by_label('배속', exact=True).focus()
    for stop, what in ((button, '분리 단추'), (switch, '원본 소리 스위치'), (slider, '음량 슬라이더'), (level, '음량 칸')):
        page.keyboard.press('Tab')
        check(stop.evaluate(FOCUSED_JS), f'Tab 순서에서 {what} 차례가 아닙니다')
    for _ in range(3):
        page.keyboard.press('Shift+Tab')
    check(button.evaluate(FOCUSED_JS), 'Shift+Tab이 분리 단추로 돌아오지 않습니다')
    shot(page, ctx, 'focused')
    page.keyboard.press('Space')
    wait_split(env, page, target)
    settle(page)
    check(page.locator('.transport .ibtn.big').get_attribute('aria-label') == '재생', '분리 단추의 Space가 재생을 시작했습니다')
    check(len(split_clips(env, target)) == 1, 'Space 한 번에 클립이 둘 생겼습니다')


def long_names(env, target, voice):
    scenes = env.dev.call('GET', f'/api/media/{voice["id"]}/scenes')
    named = {cut_of(env, target, 'c_on')['scene']: LONG_NAME, cut_of(env, target, 'c_low')['scene']: ''}
    batch(env, target, [{'op': 'scene.label', 'target_id': s['id'], 'expected_rev': s['rev'], 'args': {'label': named[s['id']], 'tags': []}} for s in scenes if s['id'] in named])


def short_chips(env, page, ctx, target):
    for zoom in SHORT_ZOOMS[ctx['width']]:
        page.evaluate(f'() => localStorage.setItem("tempest.timeline.zoom", "{zoom}")')
        open_editor(env, page, target)
        page.locator('.clip.cut .cut-sound').first.wait_for(state='attached')
        page.wait_for_timeout(600)
        for chip in page.evaluate(CHIPS_JS):
            check(chip['whole'], f'배율 {zoom}: 첫 글자와 …가 들어가지 않는 칩에 글자 조각이 남습니다: {chip}')
            check(chip['shown'] or chip['id'] == 'c_short', f'배율 {zoom}: 말줄임이 들어가는 컷의 칩이 숨었습니다: {chip}')
        page.locator('.clip.cut[data-cut="c_short"]').scroll_into_view_if_needed()
        shot(page, ctx, f'short-z{zoom}')


def narrow_16(env, page, ctx):
    target, voice = stage(env, ctx, '좁은 폭의 긴 이름 컷')
    long_names(env, target, voice)
    opened(env, page, target)
    truncated = False
    for zoom in (0.4, 0.7, 1, 1.6, 4, 8):
        page.evaluate(f'() => localStorage.setItem("tempest.timeline.zoom", "{zoom}")')
        open_editor(env, page, target)
        page.locator('.clip.cut .cut-sound').first.wait_for(state='attached')
        page.wait_for_timeout(300)
        found = marks(page)
        for mark in found.values():
            check(not mark['covers'] and mark['inside'], f'배율 {zoom}: 소리 표시가 글자를 가리거나 컷을 벗어납니다: {mark}')
            check(not mark['seen'] or mark['width'] > 80, f'배율 {zoom}: 표시가 들어갈 폭이 안 되는 컷에 표시가 있습니다: {mark}')
            check(mark['level'] and mark['under'] and mark['centred'], f'배율 {zoom}: 표시 칩이 길이 칩과 나란하지 않거나 이름 칩과 겹칩니다: {mark}')
            check(mark['elided'], f'배율 {zoom}: 잘린 컷 이름이 말줄임으로 끝나지 않습니다: {mark}')
        truncated = truncated or any(mark['seen'] and mark['cutOff'] for mark in found.values())
        check(page.evaluate(OVERFLOW_JS), f'배율 {zoom}: 화면이 가로로 넘칩니다')
    check(marks(page)['c_on']['seen'], '넓게 키운 컷에 표시가 없습니다')
    check(truncated, '표시가 있는 컷에서 이름이 잘리는 경우가 시험되지 않았습니다')
    short_chips(env, page, ctx, target)
    page.evaluate('() => localStorage.setItem("tempest.timeline.zoom", "1")')
    open_editor(env, page, target)
    body(page, 'c_on').click()
    waved(page, 'c_on')
    button, switch, _, _ = controls(page)
    if ctx['width'] > 360:
        page.get_by_role('separator', name='편집 속성 크기').focus()
        for _ in range(30):
            page.keyboard.press('ArrowRight')
    button.scroll_into_view_if_needed()
    one, two = button.bounding_box(), switch.bounding_box()
    check(abs((one['y'] + one['height'] / 2) - (two['y'] + two['height'] / 2)) <= 1 and one['x'] + one['width'] <= two['x'] and abs(one['width'] - one['height']) <= 1,
          f'좁은 속성창에서 분리 단추와 스위치가 한 줄에 맞지 않습니다: {one}, {two}')
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), '좁은 폭에서 속성창이나 화면이 가로로 넘칩니다')
    page.wait_for_timeout(600)
    shot(page, ctx, 'inspector')
    page.locator('.tl').scroll_into_view_if_needed()
    shot(page, ctx, 'timeline')


def error_17(env, page, ctx):
    target, _ = picked(env, page, ctx, '분리 저장 실패')
    waved(page, 'c_on')
    button, switch, _, _ = controls(page)
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'probe'}))
    button.click()
    page.get_by_text(TOAST).first.wait_for()
    page.wait_for_timeout(300)
    check(switch.get_attribute('aria-checked') == 'true' and button.count() == 1, '분리에 실패했는데 원본 소리 줄이 돌아오지 않았습니다')
    check(page.locator('.clip.aud').count() == 1, '분리에 실패했는데 새 클립이 남았습니다')
    check(body(page, 'c_on').get_attribute('aria-pressed') == 'true', '분리에 실패한 뒤 선택이 컷을 떠났습니다')
    check_marks(page, '분리 실패 뒤')
    check(split_clips(env, target) == [] and cut_of(env, target, 'c_on')['audio'] == {'level_db': 0}, '실패한 분리가 문서를 바꿨습니다')
    shot(page, ctx, 'rolled-back')
    page.unroute('**/api/projects/*/batch')
    button.click()
    wait_split(env, page, target)


def resize_18(env, page, ctx):
    target, _ = picked(env, page, ctx, '창 크기 바꾼 컷 소리')
    waved(page, 'c_on')
    for width, height in ((1100, 800), (390, 844), (1440, 900)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(500)
        check_marks(page, f'{width} 폭')
        check(marks(page)['c_on']['wave'] and page.evaluate(PAINTED_JS, 'c_on') > 0, f'{width} 폭에서 컷 파형이 비었습니다')
        check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), f'{width} 폭에서 속성창이나 화면이 넘칩니다')
        check(page.get_by_role('button', name='소리 분리').count() == 1 and body(page, 'c_on').get_attribute('aria-pressed') == 'true', f'{width} 폭에서 선택이나 분리 단추가 사라졌습니다')
        shot(page, ctx, f'at-{width}')


STATES = [
    ('cut-sound-wave', wave, [1440, 360], ()),
    ('cut-sound-pending', pending, [1440], ()),
    ('cut-sound-off', off, [1440], ()),
    ('cut-sound-split', split, [1440, 360], ()),
    ('cut-sound-replace', replace, [1440], ()),
    ('cut-sound-cover', cover, [1440], STACKED),
    ('cut-sound-focus-14', focus_14, [1440], ()),
    ('cut-sound-tab-15', tab_15, [1440], ()),
    ('cut-sound-narrow-16', narrow_16, [1440, 360], ()),
    ('cut-sound-error-17', error_17, [1440], SAVE_FAILED),
    ('cut-sound-resize-18', resize_18, [1440], ()),
]
