import time

from playwright.sync_api import TimeoutError as PlaywrightTimeout

from probe_editor import doc, open_editor, select_cut
from probe_shorts import open_shorts
from probe_shorts_seed import Shorts
from probe_support import check

IDLE_MS = 300
SETTLE_MS = 900


def seed(env, ctx, name, cuts=1, music_gap=None):
    lib = env.library()
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '라이브러리 시험')
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [lib['ready']['id']]})
    music = env.seed.timeline(target, lib['scenes'], cuts=0, grid=False)
    ops = [{'op': 'cut.add_from_scene', 'args': {'id': f'k{i}', 'scene_id': lib['scenes'][i]['id']}} for i in range(cuts)]
    if ops:
        batch(env, target, ops)
    if music_gap is not None:
        end = max([cut['seq_out'] for cut in doc(env, target)['cuts']], default=0)
        batch(env, target, [{'op': 'audio.add_clip', 'args': {'id': 'a_keys', 'track': 'music', 'media': music['id'], 'seq_in': 0, 'seq_out': end + music_gap}}])
    return target


def version(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']


def batch(env, target, ops):
    return env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version(env, target), 'batch_id': f'keys-{time.time_ns()}', 'ops': ops})


def frame(page):
    return int(page.locator('.pv-stage').get_attribute('data-frame'))


def reach(page, want, what):
    try:
        page.wait_for_function('(want) => Number(document.querySelector(".pv-stage").dataset.frame) === want', arg=want, timeout=4000)
    except PlaywrightTimeout:
        check(False, f'{what}: 재생 위치가 {frame(page)}이고 {want}이어야 합니다')


def still(page, want, what):
    page.wait_for_timeout(IDLE_MS)
    check(frame(page) == want, f'{what}: 재생 위치가 {want}에서 {frame(page)}로 바뀌었습니다')


def cut_in(env, target, cut_id):
    return next(cut for cut in doc(env, target)['cuts'] if cut['id'] == cut_id)['seq_in']


def saved(env, target, cut_id, want, what):
    deadline = time.time() + 6
    while time.time() < deadline:
        if cut_in(env, target, cut_id) == want:
            return
        time.sleep(0.1)
    check(False, f'{what}: 저장된 {cut_id}의 seq_in이 {cut_in(env, target, cut_id)}이고 {want}이어야 합니다')


def playhead(env, page, ctx):
    target = seed(env, ctx, '재생 위치 키', cuts=2)
    open_editor(env, page, target)
    page.locator('.pv-stage').wait_for()
    start = frame(page)
    for _ in range(5):
        page.keyboard.press('ArrowRight')
    reach(page, start + 5, '오른쪽 5번')
    page.keyboard.press('Shift+ArrowRight')
    reach(page, start + 15, 'Shift+오른쪽')
    page.keyboard.press('ArrowLeft')
    reach(page, start + 14, '왼쪽')
    page.locator('.drawer-slot input').first.focus()
    page.keyboard.press('ArrowRight')
    still(page, start + 14, '입력 칸에 초점')
    page.get_by_role('radiogroup', name='에이전트 쓰기').get_by_role('radio', name='열림').focus()
    page.keyboard.press('ArrowRight')
    still(page, start + 14, '보류 라디오에 초점')


def nudge(env, page, ctx):
    target = seed(env, ctx, '컷 한 프레임 옮기기', cuts=1)
    open_editor(env, page, target)
    select_cut(page)
    before = doc(env, target)['cuts'][0]
    v0 = version(env, target)
    for _ in range(3):
        page.keyboard.press('Control+ArrowRight')
    page.wait_for_function('(want) => document.querySelector("[data-cut=k0] .clip-body").dataset.start === String(want)', arg=before['seq_in'] + 3, timeout=3000)
    check(version(env, target) == v0, '키를 누르는 동안 이미 저장됐습니다(0.3초 쉴 때까지 모아야 합니다)')
    saved(env, target, 'k0', before['seq_in'] + 3, 'Ctrl+오른쪽 3번')
    moved = doc(env, target)['cuts'][0]
    check(moved['seq_out'] - moved['seq_in'] == before['seq_out'] - before['seq_in'], f'컷 길이가 바뀌었습니다: {moved}')
    check(version(env, target) == v0 + 1, f'세 번이 한 묶음(판 +1)이 아닙니다: 판 {v0} -> {version(env, target)}')
    page.keyboard.press('Control+z')
    saved(env, target, 'k0', before['seq_in'], '되돌리기 한 번')


def nudge_wall(env, page, ctx):
    target = seed(env, ctx, '옆 컷에 붙은 컷', cuts=2)
    open_editor(env, page, target)
    select_cut(page, 1)
    first = doc(env, target)['cuts'][1]['seq_in']
    check(doc(env, target)['cuts'][0]['seq_out'] == first, '시험 자료의 두 컷이 맞닿아 있지 않습니다')
    v0 = version(env, target)
    for _ in range(2):
        page.keyboard.press('Control+ArrowLeft')
    page.wait_for_timeout(IDLE_MS + SETTLE_MS)
    check(version(env, target) == v0 and cut_in(env, target, 'k1') == first, '옆 컷에 붙은 컷이 그쪽으로 밀려 들어갔습니다')
    page.keyboard.press('Control+ArrowRight')
    saved(env, target, 'k1', first + 1, '벽 반대쪽')


def past_picture(env, page, ctx):
    target = seed(env, ctx, '그림 뒤 소리', cuts=1, music_gap=240)
    picture = max(cut['seq_out'] for cut in doc(env, target)['cuts'])
    end = picture + 240
    open_editor(env, page, target)
    canvas = page.locator('.tl-canvas').bounding_box()
    ruler = page.locator('.tl-ruler').bounding_box()
    px = 56 * 1001 / 60000
    aim = picture + 120
    page.mouse.click(canvas['x'] + aim * px, ruler['y'] + ruler['height'] / 2)
    page.wait_for_function('(past) => Number(document.querySelector(".pv-stage").dataset.frame) > past', arg=picture, timeout=3000)
    check(abs(frame(page) - aim) <= 1, f'눈금을 그림 끝 뒤({aim})로 옮겼는데 {frame(page)}입니다')
    page.get_by_role('button', name='재생').click()
    reach(page, end, '소리 끝까지 재생')
    page.get_by_role('button', name='재생').wait_for()
    check(frame(page) == end, f'재생이 문서 끝({end})에서 멈추지 않았습니다: {frame(page)}')


def audio_only(env, page, ctx):
    target = seed(env, ctx, '소리만', cuts=0, music_gap=240)
    check(not doc(env, target)['cuts'], '시험 자료에 컷이 있습니다')
    open_editor(env, page, target)
    play = page.get_by_role('button', name='재생')
    check(play.is_enabled(), '컷 없이 소리 클립만 있는데 재생 단추가 꺼져 있습니다')
    play.click()
    page.wait_for_function('() => Number(document.querySelector(".pv-stage").dataset.frame) > 0', timeout=4000)
    page.get_by_role('button', name='멈춤').click()


def shorts_project(env, ctx, name, cuts):
    return Shorts(env).project(ctx, name, cuts=cuts)


def shorts_playhead(env, page, ctx):
    target = shorts_project(env, ctx, '숏츠 재생 위치 키', 3)
    open_shorts(env, page, target)
    start = frame(page)
    for _ in range(5):
        page.keyboard.press('ArrowRight')
    reach(page, start + 5, '숏츠 오른쪽 5번')
    page.keyboard.press('Shift+ArrowRight')
    reach(page, start + 15, '숏츠 Shift+오른쪽')
    page.get_by_role('button', name='중심 옮기기').focus()
    page.keyboard.press('ArrowRight')
    still(page, start + 15, '숏츠 미리보기 손잡이에 초점')


def shorts_nudge(env, page, ctx):
    shorts = Shorts(env)
    target = shorts_project(env, ctx, '숏츠 컷 한 프레임 옮기기', 2)
    second = next(cut for cut in shorts.doc(target)['doc']['cuts'] if cut['id'] == 'c_seed1')
    shorts.batch(target, [{'op': 'cut.move', 'target_id': 'c_seed1', 'expected_rev': second['rev'], 'args': {'seq_in': second['seq_in'] + 60}}])
    open_shorts(env, page, target)
    before = cut_in(env, target, 'c_seed0')
    v0 = version(env, target)
    for _ in range(3):
        page.keyboard.press('Control+ArrowRight')
    saved(env, target, 'c_seed0', before + 3, '숏츠 Ctrl+오른쪽 3번')
    check(version(env, target) == v0 + 1, f'숏츠: 세 번이 한 묶음(판 +1)이 아닙니다: 판 {v0} -> {version(env, target)}')
    page.keyboard.press('Control+z')
    saved(env, target, 'c_seed0', before, '숏츠 되돌리기 한 번')


STATES = [
    ('keys-playhead', playhead, [1440], ()),
    ('keys-nudge', nudge, [1440], ()),
    ('keys-nudge-wall', nudge_wall, [1440], ()),
    ('play-past-picture', past_picture, [1440], ()),
    ('play-audio-only', audio_only, [1440], ()),
]
SHORTS_STATES = [
    ('keys-playhead-shorts', shorts_playhead, [1440], ()),
    ('keys-nudge-shorts', shorts_nudge, [1440], ()),
]
