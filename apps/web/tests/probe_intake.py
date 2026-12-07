import hashlib
import os
import time
from pathlib import Path
from urllib.parse import quote

from probe_media import upload as upload_bytes
from probe_support import LINES_JS, LONG_TITLE, MIB, check, near

DROP_NAMES = ['boss_take.mp4', 'field_take.mov', 'loose_theme.wav', 'title_font.ttf']
SKIPPED_NAMES = ['.DS_Store', 'shot_list_notes.docx']
FOCUSED = 'el => el === document.activeElement'
NO_OVERFLOW = '() => document.documentElement.scrollWidth <= innerWidth'
NOTE_GAP = '''() => [document.querySelector('.folder-note').getBoundingClientRect().top - document.querySelector('.up-drop').getBoundingClientRect().bottom,
  parseFloat(getComputedStyle(document.querySelector('.pcol')).rowGap)]'''
BUSY_STATE = '''(el) => { const ring = el.querySelector('svg.spin'); return {text: el.textContent, label: el.getAttribute('aria-label') || '',
  opacity: getComputedStyle(el).opacity, off: el.disabled, ring: ring ? ring.getBoundingClientRect().width : 0,
  moving: el.getAnimations({subtree: true}).filter(a => a.animationName === 'spin').length}; }'''
LONG_SKIPPED = [f'촬영 메모 {n:02d} 보스전 두 번째 판의 카메라 위치 정리.docx' for n in range(14)]
POSTER_STATE = '''() => [...document.querySelectorAll('.pcard')].map(card => {
  const poster = card.querySelector('.poster').getBoundingClientRect();
  const frame = card.querySelector('.poster-frame').getBoundingClientRect();
  const img = card.querySelector('.poster-frame img');
  return {title: card.querySelector('.t').textContent, image: Boolean(img && img.complete && img.naturalWidth > 0),
    icon: Boolean(card.querySelector('.poster-frame svg')), skeleton: Boolean(card.querySelector('.poster-frame .skeleton')),
    posterHeight: poster.height, frameHeight: frame.height, frameRatio: frame.width / frame.height,
    box: img && [img.getBoundingClientRect().width, img.getBoundingClientRect().height, frame.width, frame.height]};
})'''
UNREADABLE_JS = '''() => {
  const original = DataTransferItem.prototype.webkitGetAsEntry;
  DataTransferItem.prototype.webkitGetAsEntry = function () {
    const entry = original.call(this);
    if (entry && entry.isDirectory) entry.createReader = () => ({readEntries: (done, failed) => failed(new Error('unreadable'))});
    return entry;
  };
}'''
SEEDED = {}
FAR_ORIGIN = 'http://originals.probe.invalid'
SLOW_NAMES = ['slow_opening.mp4', 'slow_boss.mp4', 'slow_field.mov', '느린 마무리 장면.mp4', 'slow_logo.mp4']
SLOW_SEC = 4


def shoot_folder(server, extra=()):
    root = server.temp / 'files' / f'{time.time_ns()}' / '촬영본'
    for name in ['보스/boss_take.mp4', '보스/title_font.ttf', '보스/shot_list_notes.docx', '필드/field_take.mov', '필드/.DS_Store', *[f'메모/{n}' for n in extra]]:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(os.urandom(MIB if path.suffix in ('.mp4', '.mov') else 128))
    return root


def upload_page(env, page, hold=True):
    if hold:
        page.route('**/blob/object?*', lambda route: None)
    target = env.dev.project(f'폴더 올리기 {time.time_ns()}', 'longform', '폴더 올리기')
    page.goto(f'{env.dev.url}/p/{target["id"]}')
    page.get_by_text(target['title']).first.wait_for()
    page.locator('.up-drop button:enabled', has_text='폴더 고르기').wait_for()
    return target


def drop(page, *paths):
    zone = page.locator('.up-drop').bounding_box()
    cdp = page.context.new_cdp_session(page)
    data = {'items': [], 'files': [str(p) for p in paths], 'dragOperationsMask': 1}
    for kind in ('dragEnter', 'dragOver', 'drop'):
        cdp.send('Input.dispatchDragEvent', {'type': kind, 'x': zone['x'] + zone['width'] / 2, 'y': zone['y'] + zone['height'] / 2, 'data': data})


def row_names(page):
    return sorted(page.locator('.up-row .name').all_inner_texts())


def pick_folder(env, page, ctx):
    page.on('filechooser', lambda chooser: None)
    upload_page(env, page)
    folder = shoot_folder(env.dev)
    button = page.get_by_role('button', name='폴더 고르기')
    page.get_by_role('button', name='파일 고르기').focus()
    page.keyboard.press('Tab')
    check(button.evaluate(FOCUSED), '파일 고르기 다음 Tab이 폴더 고르기가 아닙니다')
    with page.expect_file_chooser() as chooser:
        page.keyboard.press('Enter')
    chooser.value.set_files(str(folder))
    page.locator('.up-row').nth(2).wait_for()
    check(row_names(page) == ['boss_take.mp4', 'field_take.mov', 'title_font.ttf'], f'고른 폴더의 진행 행이 다릅니다: {row_names(page)}')
    check(page.get_by_text('건너뛴 파일 2개').count() == 1, '건너뛴 수 안내가 없습니다')
    check(sorted(page.locator('.skipped-names').inner_text().split(', ')) == SKIPPED_NAMES, '건너뛴 이름이 다릅니다')
    check(button.evaluate(FOCUSED), '폴더를 고른 뒤 초점이 폴더 고르기 단추에 없습니다')
    boxes = [page.get_by_role('button', name=name).bounding_box() for name in ('파일 고르기', '폴더 고르기')]
    check(near([b['height'] for b in boxes]), f'두 고르기 단추 높이가 다릅니다 {boxes}')
    check(near([b['y'] for b in boxes]) if ctx['width'] >= 720 else near([b['x'] for b in boxes]) and near([b['width'] for b in boxes]), f'두 고르기 단추가 맞지 않습니다 {boxes}')
    check(page.evaluate(NO_OVERFLOW), '가로 넘침이 있습니다')


def drop_mixed(env, page, ctx):
    upload_page(env, page)
    drop(page, shoot_folder(env.dev), env.dev.write_file('loose_theme.wav', 512)[0])
    page.locator('.up-row').nth(3).wait_for()
    check(row_names(page) == DROP_NAMES, f'놓은 폴더와 파일의 진행 행이 다릅니다: {row_names(page)}')
    check(page.get_by_text('건너뛴 파일 2개').count() == 1, '건너뛴 수 안내가 없습니다')
    check(sorted(page.locator('.skipped-names').inner_text().split(', ')) == SKIPPED_NAMES, '건너뛴 이름이 다릅니다')
    check_note_follows_zone(page)


def check_note_follows_zone(page):
    gap, usual = page.evaluate(NOTE_GAP)
    check(near([gap, usual]), f'끌어 놓는 곳과 안내 사이가 {gap}, 평소 간격이 {usual}입니다')


def stalled_page(env, page):
    page.route('**/blob/object?*', lambda route: None)
    target = env.dev.project(f'멈춘 폴더 {time.time_ns()}', 'longform', '폴더 올리기')
    for n in range(16):
        upload_bytes(env.dev, target['id'], f'earlier_take_{n:02d}.mp4', b'x' * 256)
    allowed, held = [], []

    def first(route):
        if allowed:
            held.append(route)
        else:
            allowed.append(1)
            route.continue_()

    tab = page.context.new_page()
    tab.route('**/blob/object?*', first)
    tab.goto(f'{env.dev.url}/p/{target["id"]}')
    tab.locator('input[type=file]:not([webkitdirectory])').set_input_files(str(env.dev.write_file('dragon_flyby_v2.mp4', 2 * MIB)[0]))
    tab.get_by_text('조각 1 / 2').wait_for()
    for route in held:
        route.abort('connectionclosed')
    tab.close()
    page.goto(f'{env.dev.url}/p/{target["id"]}')
    page.get_by_text(target['title']).first.wait_for()
    page.get_by_text('멈춘 파일 1개').wait_for()
    page.locator('.up-row').nth(16).wait_for()
    page.locator('.up-drop').evaluate('el => el.scrollIntoView({block: "end"})')


def check_stalled_note(page, ctx, name):
    page.wait_for_timeout(800)
    page.screenshot(path=str(ctx['out'] / f'{name}-viewport-{ctx["width"]}.png'))
    note, zone, height = page.locator('.folder-note').bounding_box(), page.locator('.up-drop').bounding_box(), page.viewport_size['height']
    check(note['y'] >= 0 and note['y'] + note['height'] <= height + 1, f'안내가 화면 밖입니다: 위 {note["y"]}, 아래 {note["y"] + note["height"]}')
    check(zone['y'] < height and zone['y'] + zone['height'] > 0, f'끌어 놓는 곳이 화면에 보이지 않습니다: {zone}')
    check_note_follows_zone(page)
    banner, rows = page.locator('.banner', has_text='멈춘 파일').bounding_box(), page.locator('.up-list').bounding_box()
    check(banner['y'] < rows['y'], '멈춘 파일 안내 줄이 목록 위에 없습니다')
    check(page.evaluate(NO_OVERFLOW), '가로 넘침이 있습니다')


def stalled_drop(env, page, ctx):
    stalled_page(env, page)
    drop(page, shoot_folder(env.dev))
    page.locator('.up-row').nth(19).wait_for()
    check_stalled_note(page, ctx, 'folder-stalled-drop')
    close = page.locator('.folder-note').get_by_role('button', name='알림 닫기')
    close.focus()
    page.keyboard.press('Enter')
    button = page.get_by_role('button', name='폴더 고르기')
    box = button.bounding_box()
    check(button.evaluate(FOCUSED) and box['y'] >= 0 and box['y'] + box['height'] <= page.viewport_size['height'], f'닫은 뒤 초점이 보이는 폴더 고르기에 없습니다: {box}')


def stalled_pick(env, page, ctx):
    stalled_page(env, page)
    page.locator('input[webkitdirectory]').set_input_files(str(shoot_folder(env.dev)))
    page.locator('.up-row').nth(19).wait_for()
    check_stalled_note(page, ctx, 'folder-stalled-pick')


def stalled_unread(env, page, ctx):
    stalled_page(env, page)
    page.evaluate(UNREADABLE_JS)
    drop(page, shoot_folder(env.dev))
    page.get_by_text('폴더를 읽지 못했어요').wait_for()
    check_stalled_note(page, ctx, 'folder-stalled-unread')


def drop_files(env, page, ctx):
    upload_page(env, page)
    drop(page, env.dev.write_file('loose_take.mp4', MIB)[0], env.dev.write_file('loose_notes.bin', 128)[0])
    page.locator('.up-row').nth(1).wait_for()
    check(row_names(page) == ['loose_notes.bin', 'loose_take.mp4'], f'파일만 놓았을 때 그대로 올리지 않습니다: {row_names(page)}')
    check(page.locator('.folder-note').count() == 0, '파일만 놓았는데 건너뜀 안내가 뜹니다')


def skipped_long(env, page, ctx):
    upload_page(env, page)
    drop(page, shoot_folder(env.dev, LONG_SKIPPED))
    page.get_by_text(f'건너뛴 파일 {len(LONG_SKIPPED) + 2}개').wait_for()
    names = page.locator('.skipped-names')
    check(names.evaluate('el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth'), '긴 건너뜀 목록이 안내 안에서 세로로만 스크롤되지 않습니다')
    check(page.evaluate(NO_OVERFLOW), '긴 건너뜀 이름이 가로로 넘칩니다')
    close = page.locator('.folder-note').get_by_role('button', name='알림 닫기')
    note, button = page.locator('.folder-note').bounding_box(), close.bounding_box()
    check(note['x'] <= button['x'] and button['x'] + button['width'] <= note['x'] + note['width'], f'닫기 단추가 안내 밖에 있습니다 {note} {button}')


def note_close(env, page, ctx):
    upload_page(env, page)
    drop(page, shoot_folder(env.dev))
    close = page.locator('.folder-note').get_by_role('button', name='알림 닫기')
    close.focus()
    page.keyboard.press('Enter')
    check(page.locator('.folder-note').count() == 0, '건너뜀 안내가 닫히지 않습니다')
    check(page.get_by_role('button', name='폴더 고르기').evaluate(FOCUSED), '안내를 닫은 뒤 초점이 폴더 고르기에 없습니다')


def unread(env, page, ctx):
    upload_page(env, page)
    page.evaluate(UNREADABLE_JS)
    drop(page, shoot_folder(env.dev))
    page.get_by_text('폴더를 읽지 못했어요').wait_for()
    check(page.locator('.up-row').count() == 0, '읽지 못한 폴더에서 행이 생깁니다')


def library(env):
    if 'library' not in SEEDED:
        used = env.dev.project('원본 내려받기 타임라인', 'longform', '원본 내려받기')
        media = [env.seed.media(used, name, 'no-scenes') for name in ['boss_rush.mp4', 'boss_rush.mp4', '보스 돌진 두 번째 판.mp4', 'unused_take.mp4']]
        cuts = [{'op': 'cut.add', 'args': {'id': f'c{i}', 'media': m['id'], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 1, 'den': 1}, 'seq_in': i * 60}} for i, m in enumerate(media[:3])]
        env.dev.call('POST', f'/api/projects/{used["id"]}/batch', {'base_version': 0, 'batch_id': 'intake-cuts', 'ops': cuts})
        unused = env.dev.project('쓰인 원본 없는 타임라인', 'longform', '원본 없음')
        env.seed.media(unused, 'raw_only.mp4', 'no-scenes')
        SEEDED['library'] = {'used': used, 'unused': unused}
    return SEEDED['library']


def open_library(env, page, which='used'):
    target = library(env)[which]
    page.goto(f'{env.dev.url}/library?scope={target["category_id"]}')
    button = page.get_by_role('button', name='사용한 원본 내려받기')
    button.wait_for()
    page.locator('.src-row').first.wait_for()
    return button


def button_used(env, page, ctx):
    button = open_library(env, page)
    page.wait_for_function('() => [...document.querySelectorAll(".lib-bar button")].some(b => b.textContent === "사용한 원본 내려받기" && !b.disabled)')
    check(button.evaluate(LINES_JS) == 1, '내려받기 단추 글이 한 줄이 아닙니다')
    upload = page.locator('.lib-bar').get_by_role('link', name='올리기').bounding_box()
    check(near([upload['height'], button.bounding_box()['height']]), '머리 단추 높이가 다릅니다')
    check(near([upload['y'], button.bounding_box()['y']]), '내려받기와 올리기 단추가 같은 줄이 아닙니다')
    check(page.evaluate(NO_OVERFLOW), '가로 넘침이 있습니다')


def button_unused(env, page, ctx):
    button = open_library(env, page, 'unused')
    page.wait_for_timeout(500)
    check(button.is_disabled(), '쓰인 원본이 없는데 단추가 켜져 있습니다')


def confirm(env, page, ctx):
    button = open_library(env, page)
    button.click()
    dialog = page.get_by_role('dialog', name='사용한 원본 내려받기')
    dialog.get_by_text('원본 3개').wait_for()
    check(dialog.get_by_role('button', name='내려받기').evaluate(FOCUSED), '연 뒤 첫 초점이 내려받기가 아닙니다')
    edges = [box['x'] + box['width'] for box in (dialog.bounding_box(), page.locator('.lib-bar').get_by_role('link', name='올리기').bounding_box())]
    check(near(edges), f'확인 창과 올리기 단추의 오른쪽 끝선이 다릅니다 {edges}')
    page.keyboard.press('Escape')
    check(dialog.count() == 0 and button.evaluate(FOCUSED), 'Esc가 창을 닫고 연 단추로 초점을 돌리지 않습니다')
    page.keyboard.press('Enter')
    dialog.wait_for()
    page.keyboard.press('Shift+Tab')
    check(dialog.get_by_role('button', name='취소').evaluate(FOCUSED), 'Shift+Tab이 취소로 가지 않습니다')
    page.keyboard.press('Enter')
    check(dialog.count() == 0 and button.evaluate(FOCUSED), '취소 뒤 초점이 연 단추에 없습니다')
    button.click()
    dialog.get_by_text('원본 3개').wait_for()
    box = dialog.bounding_box()
    check(box['x'] >= 0 and box['x'] + box['width'] <= ctx['width'], f'확인 창이 화면 밖에 있습니다 {box}')
    check(page.evaluate(NO_OVERFLOW), '가로 넘침이 있습니다')


def run(env, page, ctx):
    button = open_library(env, page)
    downloads = []
    page.on('download', lambda item: downloads.append(item.suggested_filename))
    button.click()
    page.get_by_role('dialog').get_by_text('원본 3개').wait_for()
    page.get_by_role('dialog').get_by_role('button', name='내려받기').click()
    busy = page.locator('.lib-bar button[aria-disabled="true"]')
    busy.wait_for()
    check(busy.evaluate(FOCUSED), '내려받기를 건 뒤 초점이 연 단추에 없습니다')
    page.screenshot(path=str(ctx['out'] / f'downloads-running-{ctx["width"]}.png'))
    page.get_by_role('button', name='사용한 원본 내려받기', exact=True).wait_for()
    page.wait_for_timeout(500)
    check(downloads == ['boss_rush.mp4', 'boss_rush (2).mp4', '보스 돌진 두 번째 판.mp4'], f'내려받은 파일 이름이 다릅니다: {downloads}')
    check(page.url.startswith(f'{env.dev.url}/library'), '내려받기가 화면을 옮겼습니다')


def slow_library(env):
    if 'slow' not in SEEDED:
        used = env.dev.project('느린 원본 타임라인', 'longform', '느린 내려받기')
        originals = {name: os.urandom(64 * 1024) for name in SLOW_NAMES}
        media = [env.seed.media(used, name, 'no-scenes', data) for name, data in originals.items()]
        cuts = [{'op': 'cut.add', 'args': {'id': f'c{i}', 'media': m['id'], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 1, 'den': 1}, 'seq_in': i * 60}} for i, m in enumerate(media)]
        env.dev.call('POST', f'/api/projects/{used["id"]}/batch', {'base_version': 0, 'batch_id': 'slow-cuts', 'ops': cuts})
        SEEDED['slow'] = {'used': used, 'originals': originals}
    return SEEDED['slow']


def run_slow(env, page, ctx):
    target = slow_library(env)
    originals = target['originals']
    names, held, downloads = {}, [], []

    def far_list(route):
        response = route.fetch()
        items = response.json()
        for item in items:
            url = f'{FAR_ORIGIN}/{item["id"]}'
            names[url] = item['download_name']
            item['url'] = url
        route.fulfill(response=response, json=items)

    page.route('**/used_media', far_list)
    page.route(f'{FAR_ORIGIN}/**', lambda route: held.append((time.monotonic() + SLOW_SEC, route)))
    page.on('download', lambda item: downloads.append(item))
    page.goto(f'{env.dev.url}/library?scope={target["used"]["category_id"]}')
    page.locator('.src-row').first.wait_for()
    page.get_by_role('button', name='사용한 원본 내려받기').click()
    page.get_by_role('dialog').get_by_text(f'원본 {len(originals)}개').wait_for()
    page.get_by_role('dialog').get_by_role('button', name='내려받기').click(no_wait_after=True)
    deadline = time.monotonic() + 30
    while len(downloads) < len(originals) and time.monotonic() < deadline:
        page.wait_for_timeout(100)
        while held and held[0][0] <= time.monotonic():
            route = held.pop(0)[1]
            name = names[route.request.url]
            route.fulfill(status=200, content_type='application/octet-stream', body=originals[name],
                          headers={'content-disposition': f"attachment; filename*=UTF-8''{quote(name)}"})
    got = {item.suggested_filename: hashlib.sha256(Path(item.path()).read_bytes()).hexdigest() for item in downloads}
    check(len(downloads) == len(originals), f'느린 응답: {len(originals)}개 가운데 {len(originals) - len(downloads)}개가 빠졌습니다: {sorted(got)}')
    check(got == {name: hashlib.sha256(data).hexdigest() for name, data in originals.items()}, f'느린 응답: 받은 이름이나 내용이 원본과 다릅니다: {sorted(got)}')
    check(page.url.startswith(f'{env.dev.url}/library'), '내려받기가 화면을 옮겼습니다')


def busy_edges(env, page, ctx):
    page.emulate_media(reduced_motion='no-preference')
    open_library(env, page)
    button = page.locator('.lib-bar button[aria-haspopup="dialog"]')
    upload = page.locator('.lib-bar').get_by_role('link', name='올리기')
    page.wait_for_function('() => !document.querySelector(".lib-bar button[aria-haspopup=dialog]").disabled')
    page.evaluate('() => document.fonts.ready.then(() => true)')
    edges = lambda: [edge for box in (button.bounding_box(), upload.bounding_box()) for edge in (box['x'], box['x'] + box['width'])]
    same = lambda a, b: all(abs(x - y) <= 1 for x, y in zip(a, b))
    idle = edges()
    button.click()
    page.get_by_role('dialog').get_by_role('button', name='내려받기').click()
    page.locator('.lib-bar button[aria-disabled="true"]').wait_for()
    page.mouse.move(0, 0)
    busy, state = edges(), button.evaluate(BUSY_STATE)
    status = page.locator('.lib-actions [role="status"][aria-live="polite"]')
    check(status.count() == 1, '진행을 알리는 role=status 영역이 없습니다')
    check('내려받는 중' in status.inner_text() and '/3' in status.inner_text(), f'진행 알림 글이 비었거나 개수가 없습니다: {status.inner_text()!r}')
    hidden = status.bounding_box()
    check(hidden['width'] <= 1 and hidden['height'] <= 1, f'진행 알림이 화면에 보입니다: {hidden}')
    page.screenshot(path=str(ctx['out'] / f'download-busy-viewport-{ctx["width"]}.png'))
    check(same(idle, busy), f'{ctx["width"]}: 내려받는 중 단추 끝이 움직입니다 평소 {idle}, 진행 {busy}')
    check(state['text'] == '사용한 원본 내려받기' and button.evaluate(LINES_JS) == 1, f'단추 글이 바뀌거나 꺾입니다: {state["text"]}')
    check(float(state['opacity']) < 1 and not state['off'], f'꺼진 모양이 아니거나 disabled를 씁니다: {state}')
    check(state['ring'] >= 13 and state['moving'] == 1, f'진행 고리가 없습니다: {state}')
    check('내려받는 중' in state['label'] and '/3' in state['label'], f'접근 이름에 개수가 없습니다: {state["label"]}')
    page.locator('.lib-bar button[aria-disabled="false"]').wait_for()
    done, state = edges(), button.evaluate(BUSY_STATE)
    check(status.inner_text() == '원본 3개 내려받기를 모두 시작했어요', f'끝난 뒤 알림이 다릅니다: {status.inner_text()!r}')
    check(same(idle, done), f'{ctx["width"]}: 끝난 뒤 단추 끝이 다릅니다 평소 {idle}, 뒤 {done}')
    check(state['ring'] == 0 and state['moving'] == 0 and state['opacity'] == '1' and state['label'] == '', f'끝난 뒤 평소 상태가 아닙니다: {state}')


def list_error(env, page, ctx):
    page.route('**/used_media', lambda route: route.fulfill(status=500, body='{}'))
    button = open_library(env, page)
    page.wait_for_timeout(300)
    button.click()
    dialog = page.get_by_role('dialog')
    dialog.get_by_text('원본 목록을 불러오지 못했어요').wait_for()
    check(dialog.get_by_role('button', name='다시 시도').evaluate(FOCUSED), '실패 창의 첫 초점이 다시 시도가 아닙니다')
    page.unroute('**/used_media')
    held = []
    page.route('**/used_media', lambda route: held.append(route))
    dialog.get_by_role('button', name='다시 시도').click()
    dialog.locator('.skeleton').wait_for()
    check(dialog.get_by_text('원본 0개').count() == 0, '다시 불러오는 동안 원본 0개가 보입니다')
    for route in held:
        route.continue_()
    page.unroute('**/used_media')
    dialog.get_by_text('원본 3개').wait_for()
    check(dialog.get_by_role('button', name='내려받기').evaluate(FOCUSED), '다시 불러온 뒤 초점이 내려받기에 없습니다')
    page.route('**/used_media', lambda route: route.fulfill(status=500, body='{}'))
    page.keyboard.press('Escape')
    button.click()
    dialog.get_by_text('원본 목록을 불러오지 못했어요').wait_for()


def posters(env):
    if 'posters' not in SEEDED:
        category = '대표 그림 확인'
        cut = env.dev.project('대표 그림 컷 있는 타임라인', 'longform', category)
        media = env.seed.media(cut, 'opening.mp4', 'no-scenes')
        env.dev.call('POST', f'/api/projects/{cut["id"]}/batch', {'base_version': 0, 'batch_id': 'poster-cut', 'ops': [
            {'op': 'cut.add', 'args': {'id': 'c0', 'media': media['id'], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 1, 'den': 1}, 'seq_in': 0}}]})
        vertical = env.dev.project('대표 그림 세로 숏츠', 'shorts50', category)
        upload_bytes(env.dev, vertical['id'], 'vertical.mp4', os.urandom(256))
        env.seed.worker.drain()
        env.dev.project(f'대표 그림 없는 {LONG_TITLE}', 'longform', category)
        SEEDED['posters'] = True


def open_posters(env, page):
    posters(env)
    page.goto(env.dev.url + '/')
    page.get_by_role('searchbox', name='프로젝트 찾기').fill('대표 그림')
    page.wait_for_function('() => document.querySelectorAll(".pcard").length === 3')


def poster_cards(page):
    return {card['title'].split(' ')[2]: card for card in page.evaluate(POSTER_STATE)}


def poster_images(env, page, ctx):
    open_posters(env, page)
    page.wait_for_function('() => [...document.querySelectorAll(".poster-frame img")].filter(i => i.complete && i.naturalWidth > 0).length === 2 && !document.querySelector(".poster-frame .skeleton")')
    cards = poster_cards(page)
    check(cards['컷']['image'] and cards['세로']['image'], f'그림 있는 카드에 그림이 없습니다 {cards}')
    check(cards['없는']['icon'] and not cards['없는']['image'], f'그림 없는 카드가 아이콘이 아닙니다 {cards}')
    for card in cards.values():
        check(near([card['posterHeight'], card['frameHeight']]), f'그림 틀이 카드 그림 자리를 채우지 않습니다 {card}')
        if card['box']:
            check(near([card['box'][0], card['box'][2]]) and near([card['box'][1], card['box'][3]]), f'그림이 틀을 채우지 않습니다 {card}')
    check(abs(cards['세로']['frameRatio'] - 9 / 16) < 0.02, '세로 카드 틀이 9:16이 아닙니다')
    target = page.locator('.pcard', has_text='컷 있는').locator('.poster').bounding_box()
    check(page.evaluate('([x, y]) => document.elementFromPoint(x, y).classList.contains("pcard-link")', [target['x'] + target['width'] / 2, target['y'] + target['height'] / 2]), '그림을 눌러도 카드가 열리지 않습니다')
    check(page.evaluate(NO_OVERFLOW), '가로 넘침이 있습니다')


def poster_loading(env, page, ctx):
    page.route('**/blob/object?*', lambda route: None)
    open_posters(env, page)
    page.locator('.poster-frame .skeleton').first.wait_for()
    check(page.locator('.poster-frame .skeleton').count() == 2, '그림을 기다리는 카드에 뼈대가 없습니다')


def poster_failed(env, page, ctx):
    page.route('**/blob/object?*', lambda route: route.fulfill(status=404, body=''))
    open_posters(env, page)
    page.wait_for_function('() => document.querySelectorAll(".poster-frame svg").length === 3')
    check(page.locator('.poster-frame img').count() == 0, '불러오기에 실패한 그림이 남아 있습니다')


def resize(env, page, ctx):
    button = open_library(env, page)
    search = page.get_by_role('searchbox', name='라벨, 태그, 파일 찾기')
    search.fill('boss')
    button.click()
    dialog = page.get_by_role('dialog')
    dialog.get_by_text('원본 3개').wait_for()
    for width in (360, ctx['width']):
        page.set_viewport_size({'width': width, 'height': 1000})
        page.wait_for_timeout(300)
        box = dialog.bounding_box()
        bar = page.locator('.lib-bar').bounding_box()
        check(box['x'] >= bar['x'] and box['x'] + box['width'] <= bar['x'] + bar['width'], f'{width}: 확인 창이 라이브러리 머리 밖에 남습니다 {box} {bar}')
        check(page.evaluate(NO_OVERFLOW), f'{width}: 가로 넘침이 있습니다')
        check(search.input_value() == 'boss', f'{width}: 찾기 글이 사라집니다')
    upload_page(env, page)
    drop(page, shoot_folder(env.dev))
    page.locator('.folder-note').wait_for()
    for width in (360, ctx['width']):
        page.set_viewport_size({'width': width, 'height': 1000})
        page.wait_for_timeout(300)
        check(page.evaluate(NO_OVERFLOW) and page.locator('.folder-note').count() == 1, f'{width}: 올리기 안내가 유지되지 않거나 넘칩니다')


STATES = [
    ('folder-pick', pick_folder, ()), ('folder-drop-mixed', drop_mixed, ()), ('folder-drop-files', drop_files, ()),
    ('folder-skipped-long', skipped_long, ()), ('folder-note-close', note_close, ()), ('folder-unread', unread, ()),
    ('folder-stalled-drop', stalled_drop, ()), ('folder-stalled-pick', stalled_pick, ()), ('folder-stalled-unread', stalled_unread, ()),
    ('download-button-used', button_used, ()), ('download-button-unused', button_unused, ()),
    ('download-confirm', confirm, ('menu',)), ('download-run', run, ()), ('download-slow', run_slow, ()), ('download-error', list_error, ('failed', 'menu')),
    ('poster-cards', poster_images, ()), ('poster-loading', poster_loading, ()), ('poster-failed', poster_failed, ('failed',)),
]
