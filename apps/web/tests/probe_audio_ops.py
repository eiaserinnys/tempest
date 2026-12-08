from probe_audio import FOCUSED_JS, HIT, LABEL_FIT_JS, MENU, MUSIC, SAVE_FAILED, SECOND, SONG_FRAMES, batch, clip_of, clips, drag, enter, field, opened, panel_of, rest, shown, sound_set, version_of, wait_clip, wait_doc
from probe_editor import open_editor
from probe_inspector import INSPECTOR_FIT_JS, OVERFLOW_JS, WORKER
from probe_media import upload
from probe_support import LINES_JS, check, check_inside_window, json_route


def focus_14(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 초점')
    opened(env, page, target)
    enter(page, '음량', '-3')
    wait_clip(env, page, target, 'a_hit', {'level_db': -3}, '음량 -3')
    shown(page, '음량', '-3')
    check(field(page, '음량').evaluate(FOCUSED_JS), 'Enter로 저장한 뒤 초점이 음량 칸을 떠났습니다')
    for name in ('음악 바꾸기', 'sfx 줄에 소리 더하기'):
        opener = page.get_by_role('button', name=name)
        opener.click()
        check(page.locator('.pop [role^=menuitem]').first.evaluate(FOCUSED_JS), f'{name}: 연 메뉴의 첫 항목에 초점이 없습니다')
        page.keyboard.press('Escape')
        check(page.locator('.pop').count() == 0 and opener.evaluate(FOCUSED_JS), f'{name}: Esc 뒤 초점이 연 단추로 돌아오지 않았습니다')
    panel_of(page).get_by_role('button', name='소리 빼기').click()
    wait_doc(env, page, target, lambda d: len(d['audio']['clips']) == 1, '빼기 단추')
    page.wait_for_function('() => document.activeElement?.getAttribute("aria-label") === "sfx 줄에 소리 더하기"')
    batch(env, target, [{'op': 'audio.add_clip', 'args': {'id': f'a_more{i}', 'track': 'sfx', 'media': clips(env, target)['a_music']['media'], 'seq_in': i * 100, 'seq_out': i * 100 + 60}} for i in range(2)])
    page.locator('.clip.aud[data-clip="a_more1"]').click()
    page.keyboard.press('Delete')
    page.wait_for_function('() => document.activeElement?.dataset.clip === "a_more0"')


def tab_15(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 Tab')
    opened(env, page, target)
    field(page, '시작').focus()
    seen = []
    order = ['시작 1프레임 더하기', '끝 1프레임 빼기', '끝', '끝 1프레임 더하기', '페이드 인 조절', '페이드 인', '페이드 아웃 조절', '페이드 아웃', '음량 조절', '음량']
    for _ in order:
        page.keyboard.press('Tab')
        seen.append(page.evaluate('() => document.activeElement.getAttribute("aria-label")'))
    check(seen == order, f'Tab 순서가 화면 순서가 아닙니다: {seen}')
    field(page, '음량').fill('-20')
    page.keyboard.press('Escape')
    check(field(page, '음량').input_value() == '0' and panel_of(page).count() == 1, 'Esc가 입력만 되돌리지 않았습니다')
    field(page, '끝').focus()
    page.keyboard.press('ArrowDown')
    check(field(page, '끝').input_value() == '419', '화살표가 한 프레임씩 줄이지 않습니다')
    page.keyboard.press('Escape')
    clip_of(page, 'a_music').focus()
    page.keyboard.press('Enter')
    check(panel_of(page).get_by_role('heading').inner_text() == MUSIC, 'Enter로 소리 클립이 골라지지 않습니다')
    clip_of(page, 'a_hit').focus()
    page.keyboard.press('Space')
    check(panel_of(page).get_by_role('heading').inner_text() == HIT, 'Space로 소리 클립이 골라지지 않습니다')
    check(page.locator('.transport .ibtn.big').get_attribute('aria-label') == '재생', '소리 클립의 Space가 재생을 시작했습니다')
    opener = page.get_by_role('button', name='sfx 줄에 소리 더하기')
    opener.focus()
    page.keyboard.press('Enter')
    items = page.get_by_role('menu', name='소리 더하기').get_by_role('menuitem')
    page.keyboard.press('ArrowDown')
    check(items.nth(1).evaluate(FOCUSED_JS), '아래 화살표가 다음 항목으로 가지 않습니다')
    page.keyboard.press('Delete')
    check(clip_of(page, 'a_hit').count() == 1, '메뉴가 열린 동안 Delete가 소리를 지웠습니다')
    page.keyboard.press('Tab')
    check(page.locator('.pop').count() == 0 and opener.evaluate(FOCUSED_JS), 'Tab으로 메뉴가 닫히고 연 단추로 돌아오지 않습니다')
    page.keyboard.press('Escape')
    check(panel_of(page).count() == 0, 'Esc가 소리 선택을 풀지 않습니다')


def narrow_16(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 좁은 폭 아주 긴 프로젝트 이름을 가진 트레일러')
    opened(env, page, target)
    if ctx['width'] > 360:
        page.get_by_role('separator', name='편집 속성 크기').focus()
        for _ in range(30):
            page.keyboard.press('ArrowRight')
        page.get_by_role('separator', name='편집 트랙 머리 크기').focus()
        for _ in range(30):
            page.keyboard.press('ArrowLeft')
    enter(page, '끝', str(120 + SONG_FRAMES))
    wait_clip(env, page, target, 'a_hit', {'seq_out': 120 + SONG_FRAMES}, '큰 끝 값')
    shown(page, '끝', str(120 + SONG_FRAMES))
    for name in ('시작', '끝', '페이드 인', '페이드 아웃', '음량'):
        check(field(page, name).evaluate('el => el.scrollWidth <= el.clientWidth'), f'{name} 값이 잘립니다')
    for unit in panel_of(page).locator('.input > .meta').all():
        check(unit.evaluate(LINES_JS) == 1, f'단위 「{unit.inner_text()}」가 두 줄입니다')
    check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), '속성창이나 화면이 가로로 넘칩니다')
    for head in page.locator('.tl-head.a').all():
        label, button = head.locator('.ell'), head.get_by_role('button')
        check(label.evaluate(LABEL_FIT_JS), f'트랙 이름 「{label.inner_text()}」가 잘립니다: {label.evaluate("el => [el.scrollWidth, el.clientWidth]")}')
        inside = head.evaluate('el => { const r = el.getBoundingClientRect(), b = el.querySelector("button").getBoundingClientRect(); return b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && b.width >= 24; }')
        check(inside and button.is_visible(), '더하기 단추가 트랙 머리 밖으로 밀렸습니다')
    swap = page.get_by_role('button', name='음악 바꾸기')
    check(swap.evaluate(LINES_JS) == 1, '음악 바꾸기 단추가 두 줄입니다')
    swap.scroll_into_view_if_needed()
    swap.click()
    menu = page.get_by_role('menu', name='음악 바꾸기')
    check_inside_window(page, menu, '좁은 폭 음악 바꾸기 메뉴')
    long_item = menu.get_by_role('menuitemradio', name=HIT)
    check(long_item.locator('.ell').evaluate(LINES_JS) == 1 and long_item.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), '긴 파일 이름이 한 줄 말줄임이 아닙니다')
    page.keyboard.press('Escape')
    rest(page)


def error_17(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 저장 실패')
    opened(env, page, target)
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'probe'}))
    enter(page, '음량', '-9')
    page.get_by_text('저장하지 못해 되돌렸어요').first.wait_for()
    page.wait_for_function('() => document.querySelector(\'.insp input[aria-label="음량"]\').value === "0"')
    left = clip_of(page, 'a_hit').bounding_box()['x']
    drag(page, 'a_hit', 200)
    page.wait_for_timeout(500)
    check(abs(clip_of(page, 'a_hit').bounding_box()['x'] - left) < 1, '저장에 실패한 끌기가 클립을 옮겨 두었습니다')
    page.keyboard.press('Delete')
    page.wait_for_timeout(500)
    check(clip_of(page, 'a_hit').count() == 1 and panel_of(page).count() == 1, '저장에 실패한 빼기가 클립이나 선택을 없앴습니다')
    page.unroute('**/api/projects/*/batch')
    enter(page, '음량', '-9')
    wait_clip(env, page, target, 'a_hit', {'level_db': -9, 'seq_in': 120}, '실패 뒤 다시 저장')


def tab_walk(page, expected, key='Tab'):
    for name, locator in expected:
        page.keyboard.press(key)
        got = page.evaluate('() => document.activeElement.getAttribute("aria-label") || document.activeElement.textContent')
        check(locator.evaluate(FOCUSED_JS), f'{key} 순서가 화면과 다릅니다: {name} 차례에 초점은 {got}')


def tab_order(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 머리 Tab 순서')
    for worker in (False, True):
        if worker:
            page.route('**/api/me', json_route(200, WORKER))
        open_editor(env, page, target)
        last = page.locator('.beatbar button').last
        head = lambda label: (f'{label} 줄 머리', page.get_by_role('group', name=f'{label} 줄 머리', exact=True))
        add = lambda label: (f'{label} 줄에 소리 더하기', page.get_by_role('button', name=f'{label} 줄에 소리 더하기'))
        stops = [] if worker else [head('V1'), head('음악'), add('음악'), head('sfx'), add('sfx')]
        rail = [('트랙 머리 경계', page.get_by_role('separator', name='편집 트랙 머리 크기'))] if ctx['width'] > 1024 else []
        order = [('비트바 마지막 단추', last), *stops, *rail, ('첫 빈 칸', page.locator('.tl-canvas button').first)]
        last.focus()
        tab_walk(page, order[1:])
        tab_walk(page, order[::-1][1:], 'Shift+Tab')


def settled(page, clip_id, start):
    page.wait_for_function('([id, start]) => document.querySelector(`[data-clip="${id}"]`)?.dataset.start === start && !document.querySelector(".saved").textContent.includes("저장 중")', arg=[clip_id, str(start)])


def clip_in_view(page, clip_id, what):
    seen = page.evaluate('''(id) => { const clip = document.querySelector(`[data-clip="${id}"]`).getBoundingClientRect();
      const heads = document.querySelector('.tl-heads').getBoundingClientRect(), view = document.querySelector('section.tl').getBoundingClientRect();
      return { left: clip.left, right: clip.right, from: heads.right, to: view.right }; }''', clip_id)
    check(seen['left'] >= seen['from'] - 0.5 and seen['right'] <= seen['to'] + 0.5, f'{what}: 옮긴 소리 클립이 화면 밖으로 나갔습니다: {seen}')


def nudge(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 한 프레임 옮기기')
    opened(env, page, target)
    before = clips(env, target)['a_hit']
    start = version_of(env, target)
    playhead = page.locator('.pv-stage').get_attribute('data-frame')
    for _ in range(3):
        page.keyboard.press('Control+ArrowRight')
    page.wait_for_function('() => document.querySelector(\'[data-clip="a_hit"]\').dataset.start === "123"', timeout=3000)
    check(version_of(env, target) == start, '키를 누르는 동안 이미 저장됐습니다')
    wait_clip(env, page, target, 'a_hit', {'seq_in': 123, 'seq_out': 423, 'src_in_t': before['src_in_t']}, 'Ctrl+오른쪽 3번')
    check(version_of(env, target) == start + 1, f'세 번이 한 번에 저장되지 않았습니다: 판 {start} -> {version_of(env, target)}')
    check(clip_of(page, 'a_hit').evaluate(FOCUSED_JS), '옮긴 뒤 초점이 클립에 없습니다')
    check(page.locator('.pv-stage').get_attribute('data-frame') == playhead, '소리를 옮기자 재생 위치가 움직였습니다')
    page.keyboard.press('Control+z')
    wait_clip(env, page, target, 'a_hit', {'seq_in': 120, 'seq_out': 420}, '되돌리기 한 번')
    settled(page, 'a_hit', 120)
    page.keyboard.press('Escape')
    check(panel_of(page).count() == 0, '선택이 풀리지 않았습니다')
    clip_of(page, 'a_hit').focus()
    page.keyboard.press('Meta+ArrowLeft')
    wait_clip(env, page, target, 'a_hit', {'seq_in': 119, 'seq_out': 419}, '고르지 않고 초점만 있는 클립 옮기기')
    settled(page, 'a_hit', 119)
    clip_of(page, 'a_music').focus()
    page.keyboard.press('Control+ArrowRight')
    clip_of(page, 'a_hit').focus()
    page.keyboard.press('Control+ArrowRight')
    wait_doc(env, page, target, lambda d: {c['id']: c['seq_in'] for c in d['audio']['clips']} == {'a_music': 1, 'a_hit': 120}, '연달아 다른 클립 옮기기')
    settled(page, 'a_music', 1)
    settled(page, 'a_hit', 120)
    clip_of(page, 'a_hit').focus()
    page.keyboard.press('Control+ArrowLeft')
    clip_of(page, 'a_music').focus()
    for _ in range(3):
        page.keyboard.press('Control+ArrowLeft')
    wait_clip(env, page, target, 'a_music', {'seq_in': 0, 'seq_out': SONG_FRAMES}, '처음 앞으로는 가지 않습니다')
    settled(page, 'a_music', 0)
    batch(env, target, [{'op': 'audio.update_clip', 'target_id': 'a_hit', 'args': {'seq_in': 3000, 'seq_out': 3300}}])
    open_editor(env, page, target)
    clip_of(page, 'a_hit').click()
    for edge, key in (('right', 'Control+ArrowRight'), ('left', 'Control+ArrowLeft')):
        page.evaluate('''(edge) => { const tl = document.querySelector('section.tl'), clip = document.querySelector('[data-clip="a_hit"]'), view = tl.clientWidth - document.querySelector('.tl-canvas').offsetLeft;
          tl.scrollLeft = edge === 'right' ? clip.offsetLeft + clip.offsetWidth - view : clip.offsetLeft; }''', edge)
        at = int(clip_of(page, 'a_hit').get_attribute('data-start'))
        for _ in range(30):
            page.keyboard.press(key)
        moved = at + (30 if edge == 'right' else -30)
        wait_clip(env, page, target, 'a_hit', {'seq_in': moved}, f'{edge} 가장자리에서 30프레임')
        settled(page, 'a_hit', moved)
        clip_in_view(page, 'a_hit', f'{edge} 가장자리')
    rest(page)


def locked_files(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 잠긴 파일')
    theme = (env.seed.fixtures / 'theme.wav').read_bytes()
    env.seed.media(target, 'broken_voice_take.wav', 'failed', theme + b'\1' * 8)
    upload(env.dev, target['id'], 'still_processing_bgm.wav', theme + b'\1' * 16)
    open_editor(env, page, target)
    page.get_by_role('button', name='음악 바꾸기').click()
    menu = page.get_by_role('menu', name='음악 바꾸기')
    menu.wait_for()
    look = '''(item) => { const light = (color) => color.match(/[\\d.]+/g).slice(0, 3).reduce((sum, v, i) => sum + Number(v) * [0.2126, 0.7152, 0.0722][i], 0);
      const style = getComputedStyle(item), meta = item.querySelector('.meta');
      return { name: light(getComputedStyle(item.querySelector('.ell')).color), meta: meta ? light(getComputedStyle(meta).color) : null, cursor: style.cursor, background: style.backgroundColor }; }'''
    open_item = menu.locator('.menu-item', has_text=SECOND)
    usual = open_item.evaluate(look)
    for name, word in (('broken_voice_take.wav', '실패'), ('still_processing_bgm.wav', '처리 중')):
        item = menu.locator('.menu-item', has_text=name)
        check(item.is_disabled() and word in item.inner_text(), f'{name}: 잠긴 항목이 아닙니다: {item.inner_text()}')
        resting = item.evaluate(look)
        item.hover()
        hovered = item.evaluate(look)
        check(resting['name'] < usual['name'] * 0.75, f'{word}: 이름이 이웃 항목보다 흐리지 않습니다: {resting} / {usual}')
        check(hovered['cursor'] == 'default' and hovered['background'] == 'rgba(0, 0, 0, 0)', f'{word}: 올리면 눌리는 것처럼 보입니다: {hovered}')
        check(resting['meta'] > resting['name'], f'{word}: 상태 글자가 이름보다 밝지 않습니다: {resting}')
        check(item.locator('.meta').evaluate(LINES_JS) == 1, f'상태 글자 「{word}」가 두 줄입니다')
    open_item.hover()
    check(open_item.evaluate(look)['background'] != 'rgba(0, 0, 0, 0)' and open_item.evaluate(look)['cursor'] == 'pointer', '고를 수 있는 항목의 올림 강조가 사라졌습니다')
    visited = set()
    for _ in range(6):
        page.keyboard.press('ArrowDown')
        visited.add(page.evaluate('() => document.activeElement.title'))
    check(visited == {MUSIC, SECOND, HIT}, f'화살표가 잠긴 항목을 건너뛰지 않습니다: {visited}')
    menu.locator('.menu-item', has_text='broken_voice_take.wav').hover()


def resize_18(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리 창 크기')
    opened(env, page, target)
    field(page, '음량').fill('-12')
    for width, height in ((1100, 800), (360, 780), (1440, 900)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(250)
        check(page.evaluate(OVERFLOW_JS) and page.evaluate(INSPECTOR_FIT_JS), f'{width} 폭에서 속성창이나 화면이 넘칩니다')
        check(field(page, '음량').input_value() == '-12', f'{width} 폭으로 바꾸자 입력 중이던 음량이 사라졌습니다')
    page.keyboard.press('Escape')
    opener = page.get_by_role('button', name='sfx 줄에 소리 더하기')
    menu = page.get_by_role('menu', name='소리 더하기')
    for width, height in ((1100, 800), (360, 780), (1440, 900)):
        opener.click()
        menu.wait_for()
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(250)
        check(menu.count() == 0, f'{width} 폭으로 바꿔도 메뉴가 옛 자리에 남았습니다')
        opener.click()
        check_inside_window(page, menu, f'{width} 폭에서 연 메뉴')
        at, box = opener.bounding_box(), menu.bounding_box()
        gap = min(abs(box['y'] - at['y'] - at['height']), abs(at['y'] - box['y'] - box['height']))
        check(gap <= 12 or box['y'] <= 5 or box['y'] + box['height'] >= height - 5, f'{width} 폭에서 메뉴가 연 단추에서 떨어졌습니다: {box} / {at}')
        page.keyboard.press('Escape')


def with_captions(env, page, ctx):
    target, _ = sound_set(env, ctx, '소리와 자막')
    batch(env, target, [{'op': 'text.add', 'args': {'id': 't_ko0', 'lang': 'ko', 'slot': 'caption', 'seq_in': 60, 'seq_out': 240, 'text': '검을 들어라'}}])
    open_editor(env, page, target)
    captions = page.get_by_role('button', name='자막', exact=True)
    caption_panel = page.get_by_role('complementary', name='자막')
    captions.click()
    caption_panel.wait_for()
    clip_of(page, 'a_hit').click()
    panel_of(page).wait_for()
    check(caption_panel.count() == 0 and captions.get_attribute('aria-pressed') == 'false', '소리 클립을 골라도 자막 칸이 남았습니다')
    captions.click()
    caption_panel.wait_for()
    check(panel_of(page).count() == 0 and clip_of(page, 'a_hit').get_attribute('aria-pressed') == 'false', '자막 칸을 열어도 소리 선택이 남았습니다')
    version = version_of(env, target)
    captions.focus()
    page.keyboard.press('Delete')
    page.wait_for_timeout(400)
    check(version_of(env, target) == version, '자막 칸에서 Delete가 소리를 지웠습니다')
    clip_of(page, 'a_hit').click()
    panel_of(page).wait_for()
    lanes = page.evaluate('''() => [...document.querySelectorAll('.tl-canvas > .tl-lane')].map((lane) => { const head = [...document.querySelectorAll('.tl-heads > .tl-head:not(.ruler-head)')];
      const at = [...lane.parentElement.querySelectorAll(':scope > .tl-lane')].indexOf(lane), a = lane.getBoundingClientRect(), b = head[at].getBoundingClientRect();
      return { kind: lane.classList.contains('t') ? 'text' : lane.classList.contains('a') ? 'audio' : 'video', off: Math.abs(a.top - b.top) + Math.abs(a.height - b.height) }; })''')
    check([lane['kind'] for lane in lanes] == ['video', 'text', 'audio', 'audio'], f'줄 순서가 영상, 자막, 소리가 아닙니다: {lanes}')
    check(all(lane['off'] <= 1 for lane in lanes), f'트랙 머리와 줄이 어긋납니다: {lanes}')
    check(page.evaluate(OVERFLOW_JS), '화면이 가로로 넘칩니다')
    rest(page)


STATES = [
    ('audio-focus-14', focus_14, [1440], ()),
    ('audio-tab-15', tab_15, [1440], ()),
    ('audio-narrow-16', narrow_16, [1440, 360], ()),
    ('audio-error-17', error_17, [1440], SAVE_FAILED),
    ('audio-resize-18', resize_18, [1440], ()),
    ('audio-tab-order', tab_order, [1440, 360], ()),
    ('audio-nudge', nudge, [1440], ()),
    ('audio-locked-files', locked_files, [1440], MENU),
    ('audio-with-captions', with_captions, [1440, 360], ()),
]
