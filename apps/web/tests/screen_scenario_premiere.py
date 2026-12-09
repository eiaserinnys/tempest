import hashlib
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from probe_support import LINES_JS, LONG_TITLE, MIB, ServerProcess, check, check_inside_window, json_route, pixel  # noqa: E402

WIDTHS = [1440, 360]
THEMES = ['dark']
WORKER = {'authorization': 'Bearer probe-worker'}
FOCUSED = 'el => el === document.activeElement'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
BUTTON = 'Premiere로 보내기'
FAILED_CONSOLE = {'rule': 'console-error', 'selector': 'console', 'why': '요약을 못 받는 상태를 보이려고 일부러 만든 500 응답을 브라우저가 기록한 것'}
POP_OVER = {'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 팝오버가 뒤 화면을 덮는 것은 의도한 겹침'}
POP_SHADE = {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 팝오버의 그림자가 덮은 뒤 화면 글자'}
OPEN = (POP_OVER, POP_SHADE)
FINAL_SKELETON = {'rule': 'console-error', 'selector': 'console', 'why': '완성본 화면이 렌더 목록을 아직 받지 못한 시험 서버의 응답을 기록한 것'}
CLIPS = ['보스전 컷 01.mp4', '보스전 컷 02.mp4', '보스전 컷 03.mp4', '보스 돌진 클로즈업.mp4', '검기 세 번.mp4', '방패 막기 뒷면.mp4']
BASE_CRUMBS = {801: [0, 53], 834: [0, 86], 1025: [70, 111]}
FIT_WIDTHS = [360, 720, 721, 768, 801, 834, 900, 1024, 1025, 1100, 1200, 1280, 1440]
HEAD_JS = '''() => {
  const head = document.querySelector('.ptop');
  const edge = innerWidth - parseFloat(getComputedStyle(head).paddingRight);
  const shown = (el) => el && el.getBoundingClientRect().width > 0;
  const crumbs = [...head.querySelectorAll('.path .crumb')].map((el) => ({width: el.getBoundingClientRect().width, full: el.scrollWidth <= el.clientWidth + 1}));
  const ends = ['.render-link', '.who-me'].map((selector) => document.querySelector(selector)).filter(shown).map((el) => el.getBoundingClientRect().right);
  return {overflow: document.documentElement.scrollWidth - innerWidth, edge, ends, crumbs};
}'''
ZIP_URL = re.compile(r'/premiere_export\.zip')
BIG = {'sources': 23, 'size': 9226378240, 'trimmed_size': 3221225472, 'slates': 6, 'empty': False, 'blocked': []}


def t(num, den=1):
    return {'num': num, 'den': den}


def contrast(a, b):
    def luminance(color):
        linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in (v / 255 for v in color)]
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    high, low = sorted((luminance(a), luminance(b)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def scenario(probe):
    server = ServerProcess()
    probe.servers.append(server)
    probe.context_options(locale='ko-KR', reduced_motion='reduce')
    seeded = {}

    def upload(project_id, name, data):
        started = server.call('POST', '/api/media/upload_init', {'project_id': project_id, 'name': name, 'size': len(data), 'part_size': MIB})
        for part in started['part_urls']:
            chunk = data[(part['part_number'] - 1) * MIB:part['part_number'] * MIB]
            urllib.request.urlopen(urllib.request.Request(part['url'], data=chunk, method='PUT', headers={'content-type': 'application/octet-stream'}), timeout=60).read()
        media = server.call('POST', '/api/media/upload_complete', {'upload_id': started['upload_id'], 'etags': [], 'sha256': hashlib.sha256(data).hexdigest()})
        job = server.call('POST', '/api/jobs/claim', {'worker_id': 'probe', 'kinds': ['probe']}, headers=WORKER)['job']
        check(job['media_id'] == media['id'], '다른 원본의 분석 작업을 받았습니다')
        result = {'duration': 12, 'width': 1920, 'height': 1080, 'fps_num': 60, 'fps_den': 1, 'vfr': False, 'frames': 720, 'codec': 'h264',
                  'has_audio': True, 'audio_codec': 'aac', 'sample_rate': 48000, 'pts_key': f'pts/{media["id"]}.json'}
        server.call('POST', f'/api/jobs/{job["id"]}/complete', {'worker_id': 'probe', 'result': result}, headers=WORKER)
        return media

    def batch(target, ops, label):
        version = server.call('GET', f'/api/projects/{target["id"]}/doc')['version']
        server.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'premiere-{label}', 'ops': ops})

    def pool():
        if 'pool' not in seeded:
            home = server.project('원본 보관', 'shorts50', '내보내기 확인')
            seeded['pool'] = {'clips': [upload(home['id'], name, f'{name}-fake-video'.encode() * 4000) for name in CLIPS],
                              'music': upload(home['id'], '주제곡 마스터.wav', b'theme-fake-wave' * 3000)}
        return seeded['pool']

    def project(title, cuts=True, slates=True, key=None, category='내보내기 확인'):
        if (key or title) in seeded:
            return seeded[key or title]
        target = server.project(title, 'shorts50', category)
        ops = [{'op': 'marker.set_beat_grid', 'args': {'bpm': 120, 'offset_frame': 0, 'bars': 4}}]
        if cuts:
            clips = pool()['clips']
            ops += [{'op': 'cut.add', 'args': {'id': f'c{i}', 'media': media['id'], 'src_in_t': t(i), 'src_out_t': t(i + 1), 'seq_in': i * 50}} for i, media in enumerate(clips)]
            ops.append({'op': 'cut.slip', 'target_id': 'c2', 'args': {'delta_t': t(1, 2)}})
            ops.append({'op': 'audio.add_clip', 'args': {'id': 'a1', 'track': 'music', 'media': pool()['music']['id'], 'seq_in': 0, 'seq_out': 300, 'level_db': -3}})
        if slates:
            ops.append({'op': 'slate.add', 'args': {'id': 's1', 'bg': '#336699', 'slot': {'from_marker': 0, 'to_marker': 2}, 'text': {'KO': '오프닝', 'EN': 'Opening'}}})
        ops.append({'op': 'output.upsert', 'args': {'name': 'main', 'lang': 'KO'}})
        batch(target, ops, target['id'][:8])
        seeded[key or title] = target
        return target

    def open_screen(page, target, tab='final'):
        page.goto(f'{server.url}/p/{target["id"]}/{tab}')
        button = page.get_by_role('button', name=BUTTON)
        button.wait_for()
        page.evaluate('() => document.fonts.ready.then(() => true)')
        return button

    def render_link(page):
        return page.get_by_role('banner').get_by_role('link', name='렌더')

    def dialog(page):
        return page.get_by_role('dialog', name=BUTTON)

    def radios(page):
        return dialog(page).get_by_role('radiogroup', name='받을 꼴')

    def row(page, label):
        return radios(page).get_by_role('radio', name=label)

    def opened(page, target):
        button = open_screen(page, target)
        button.click()
        radios(page).wait_for()
        return button

    def box(locator):
        return locator.bounding_box()

    def check_dialog_fits(page, what):
        pop = dialog(page)
        check_inside_window(page, pop, f'{what}: 팝오버')
        check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 가로 넘침이 생깁니다')

    def header(page, ctx):
        button = open_screen(page, project('게임 숏츠 #14 보스전'))
        render = render_link(page)
        a, b = box(button), box(render)
        check(abs(a['height'] - b['height']) <= 1, f'머리 단추 높이가 렌더 링크와 다릅니다: {a["height"]} / {b["height"]}')
        check(abs((a['y'] + a['height'] / 2) - (b['y'] + b['height'] / 2)) <= 1, '머리 단추 세로 가운데가 렌더 링크와 어긋납니다')
        check(a['x'] + a['width'] <= b['x'] + 0.5, f'머리 단추가 렌더 링크 오른쪽이거나 겹칩니다: {a} / {b}')
        check_inside_window(page, button, '머리 단추')
        check_inside_window(page, render, '렌더 링크')
        check(page.evaluate(NO_OVERFLOW_JS), '머리에서 가로 넘침이 생깁니다')
        check(button.evaluate(LINES_JS) <= 1, '머리 단추 글이 꺾입니다')
        check(button.get_attribute('aria-label') == BUTTON, '머리 단추 접근 이름이 다릅니다')

    def open_real(page, ctx):
        button = opened(page, project('게임 숏츠 #14 보스전'))
        pop = dialog(page)
        radios(page).wait_for()
        check(dialog(page).get_by_role('radio').count() == 3, '갈래 라디오가 셋이 아닙니다')
        check([r.inner_text().split('\n')[0] for r in dialog(page).get_by_role('radio').all()] == ['전체', '쓴 부분만', 'XML만'], '라디오 이름과 순서가 다릅니다')
        check(dialog(page).get_by_text('슬레이트').count() == 0, '요약 줄이 라디오 묶음으로 바뀌지 않았습니다')
        check(pop.get_by_role('button', name='받기').evaluate(FOCUSED), '열린 뒤 첫 초점이 받기가 아닙니다')
        check(button.get_attribute('aria-expanded') == 'true', '열린 팝오버의 단추 aria-expanded가 true가 아닙니다')
        check_dialog_fits(page, '열림')

    def open_big(page, ctx):
        page.route('**/premiere_export', json_route(200, BIG))
        opened(page, project('게임 숏츠 #14 보스전'))
        pop = dialog(page)
        radios(page).wait_for()
        check(row(page, '전체').inner_text().endswith('8.6GB'), '전체 행의 크기 표시가 없습니다')
        check(row(page, '쓴 부분만').inner_text().endswith('약 3.0GB'), '쓴 부분만 행의 예상 크기 표시가 없습니다')
        check(row(page, 'XML만').inner_text().strip() == 'XML만', 'XML만 행에 크기가 보입니다')
        check(pop.get_by_role('button', name='받기').is_enabled(), '받을 수 있는 요약인데 받기가 꺼져 있습니다')
        check_dialog_fits(page, '큰 요약')
        check(all(strong.evaluate('el => el.scrollWidth <= el.clientWidth + 1') for strong in pop.locator('strong').all()), '갈래 이름이 잘립니다')

    def loading(page, ctx):
        held = []
        page.route('**/premiere_export', lambda route: held.append(route))
        open_screen(page, project('게임 숏츠 #14 보스전')).click()
        pop = dialog(page)
        pop.locator('.skeleton').first.wait_for()
        check(pop.get_by_role('button', name='받기').is_disabled(), '불러오는 동안 받기가 눌립니다')
        check(radios(page).count() == 0, '불러오는 동안 갈래 라디오가 보입니다')
        check_dialog_fits(page, '로딩')
        page.screenshot(path=str(ctx['out'] / f'premiere-loading-hold-{ctx["width"]}.png'))
        frame, bone = box(pop), box(pop.locator('.skeleton').first)
        middle = bone['y'] + bone['height'] / 2
        seen = contrast(pixel(page, bone['x'] + bone['width'] / 2, middle), pixel(page, frame['x'] + 4, middle))
        receive = box(pop.get_by_role('button', name='받기'))
        for route in held:
            route.continue_()
        page.unroute('**/premiere_export')
        radios(page).wait_for()
        check(pop.get_by_role('button', name='받기').evaluate(FOCUSED), '불러온 뒤 첫 초점이 받기가 아닙니다')
        grown = box(pop)['height'] - frame['height']
        moved = box(pop.get_by_role('button', name='받기'))['y'] - receive['y']
        check(abs(grown) <= 1 and abs(moved) <= 1, f'로딩 뒤 팝오버 높이가 {grown}px, 받기 위치가 {moved}px 바뀝니다')
        check(seen >= 1.1, f'동작 줄임 설정에서 뼈대가 팝오버 바탕과 구분되지 않습니다: 대비 {seen:.2f}')
        page.route('**/premiere_export', lambda route: None)
        page.keyboard.press('Escape')
        page.get_by_role('button', name=BUTTON).click()
        pop.locator('.skeleton').first.wait_for()

    def error(page, ctx):
        page.route('**/premiere_export', json_route(500, {}))
        button = open_screen(page, project('게임 숏츠 #14 보스전'))
        button.click()
        pop = dialog(page)
        pop.get_by_text('내보내기 정보를 불러오지 못했어요').wait_for()
        check(pop.get_by_role('button', name='다시 시도').evaluate(FOCUSED), '실패 창의 첫 초점이 다시 시도가 아닙니다')
        check(pop.get_by_role('button', name='받기').count() == 0, '실패 창에 받기가 남아 있습니다')
        check_dialog_fits(page, '실패')
        page.screenshot(path=str(ctx['out'] / f'premiere-error-hold-{ctx["width"]}.png'))
        page.unroute('**/premiere_export')
        held = []
        page.route('**/premiere_export', lambda route: held.append(route))
        pop.get_by_role('button', name='다시 시도').click()
        pop.locator('.skeleton').first.wait_for()
        check(pop.get_by_text('내보내기 정보를 불러오지 못했어요').count() == 0, '다시 시도하는 동안 실패 안내가 남아 있습니다')
        for route in held:
            route.continue_()
        page.unroute('**/premiere_export')
        radios(page).wait_for()
        check(pop.get_by_role('button', name='받기').evaluate(FOCUSED), '다시 불러온 뒤 첫 초점이 받기가 아닙니다')
        page.route('**/premiere_export', json_route(500, {}))
        page.keyboard.press('Escape')
        button.click()
        pop.get_by_text('내보내기 정보를 불러오지 못했어요').wait_for()

    def empty(page, ctx):
        opened(page, project('빈 프로젝트', cuts=False, slates=False))
        pop = dialog(page)
        pop.get_by_text('보낼 컷이 없어요').wait_for()
        check(pop.get_by_role('button', name='받기').is_disabled(), '보낼 컷이 없는데 받기가 눌립니다')
        check_dialog_fits(page, '컷 없음')

    def blocked(page, ctx):
        page.route('**/premiere_export', json_route(200, {**BIG, 'blocked': [{'id': 'x', 'reason': 'forbidden'}]}))
        opened(page, project('게임 숏츠 #14 보스전'))
        pop = dialog(page)
        pop.get_by_text('볼 수 없는 원본이 있어 받을 수 없어요').wait_for()
        check(pop.get_by_role('button', name='받기').is_disabled(), '볼 수 없는 원본이 있는데 받기가 눌립니다')
        check_dialog_fits(page, '막힘')

    def long_title(page, ctx):
        button = opened(page, project(LONG_TITLE, key='long'))
        check_inside_window(page, button, '긴 제목: 머리 단추')
        check(render_link(page).evaluate('el => el.getBoundingClientRect().right <= innerWidth + 0.5'), '긴 제목: 렌더 링크가 밀려납니다')
        a, b = box(button), box(render_link(page))
        check(a['x'] + a['width'] <= b['x'] + 0.5, '긴 제목: 머리 단추와 렌더 링크가 겹칩니다')
        check_dialog_fits(page, '긴 제목')

    def focus_14(page, ctx):
        button = opened(page, project('게임 숏츠 #14 보스전'))
        pop = dialog(page)
        radios(page).wait_for()
        check(pop.get_by_role('button', name='받기').evaluate(FOCUSED), '열었을 때 첫 초점이 받기가 아닙니다')
        page.keyboard.press('Escape')
        check(dialog(page).count() == 0, 'Esc가 팝오버를 닫지 않습니다')
        check(button.evaluate(FOCUSED), 'Esc로 닫은 뒤 초점이 머리 단추로 돌아가지 않습니다')
        button.click()
        radios(page).wait_for()
        pop.get_by_role('button', name='취소').click()
        check(dialog(page).count() == 0 and button.evaluate(FOCUSED), '취소로 닫은 뒤 초점이 머리 단추로 돌아가지 않습니다')

    def keys_15(page, ctx):
        button = opened(page, project('게임 숏츠 #14 보스전'))
        pop = dialog(page)
        radios(page).wait_for()
        url, top = page.url, page.evaluate('scrollY')
        page.keyboard.press('Tab')
        focused = page.evaluate('() => document.activeElement.textContent.trim()')
        check(focused == '렌더', f'받기 다음 Tab이 렌더 링크가 아닙니다: {focused!r}')
        page.keyboard.press('Shift+Tab')
        check(pop.get_by_role('button', name='받기').evaluate(FOCUSED), 'Shift+Tab이 받기로 돌아오지 않습니다')
        page.keyboard.press('Shift+Tab')
        check(pop.get_by_role('button', name='취소').evaluate(FOCUSED), 'Shift+Tab 다음이 취소가 아닙니다')
        page.keyboard.press('Shift+Tab')
        check(row(page, '전체').evaluate(FOCUSED), '취소 앞 Tab이 고른 갈래 라디오가 아닙니다')
        page.keyboard.press('Tab')
        hidden = page.evaluate('() => [...document.querySelectorAll("a, button, [tabindex]")].filter((el) => el.offsetParent === null && getComputedStyle(el).position !== "fixed" && el === document.activeElement).length')
        check(hidden == 0, '보이지 않는 요소에 초점이 들어갑니다')
        page.keyboard.press('Escape')
        check(dialog(page).count() == 0 and button.evaluate(FOCUSED), 'Esc로 닫히지 않거나 초점이 머리 단추로 돌아가지 않습니다')
        check(page.url == url and page.evaluate('scrollY') == top, 'Esc가 바깥 화면을 바꿨습니다')
        button.focus()
        button.click()
        radios(page).wait_for()
        button.focus()
        page.keyboard.press('Escape')
        check(dialog(page).count() == 0, '초점이 머리 단추에 있을 때 Esc가 팝오버를 닫지 않습니다')

    def header_fit(page, ctx):
        width = ctx['width']
        for tab in ('edit', 'final'):
            button = open_screen(page, project('게임 숏츠 #14 보스전'), tab)
            page.wait_for_timeout(200)
            head = page.evaluate(HEAD_JS)
            page.locator('.ptop').screenshot(path=str(ctx['out'] / f'premiere-header-fit-{tab}-{width}.png'))
            what = f'{tab} {width}px'
            check(head['overflow'] <= 0, f'{what}: 머리가 창보다 넓습니다 ({head["overflow"]}px)')
            check(head['ends'] and all(end <= head['edge'] + 0.5 for end in head['ends']), f'{what}: 렌더 단추나 아바타가 머리 끝선 밖입니다 {head["ends"]} / {head["edge"]}')
            title = head['crumbs'][-1]
            if width >= 900 and (width <= 1024 or width >= 1100):
                check(title['full'] and title['width'] > 0, f'{what}: 대표 제목이 다 보이지 않습니다')
            for mine, floor in zip(head['crumbs'], BASE_CRUMBS.get(width, [])):
                least = floor * 0.75 if width == 1025 else floor
                check(mine['width'] >= least - 0.5, f'{what}: 경로 폭이 기준보다 줄었습니다 {mine["width"]} / 기준 {least}')
            if width <= 1200:
                check(button.get_attribute('title') == BUTTON, f'{what}: 아이콘만 남은 Premiere 단추에 title이 없습니다')
            if width <= 720:
                check(render_link(page).get_attribute('title') == '렌더', f'{what}: 아이콘만 남은 렌더 단추에 title이 없습니다')

    def modes(page, ctx):
        opened(page, project('게임 숏츠 #14 보스전'))
        pop = dialog(page)
        labels = ['전체', '쓴 부분만', 'XML만']
        rows = [row(page, label) for label in labels]
        boxes = [box(r) for r in rows]
        check(all(boxes[i]['y'] + boxes[i]['height'] <= boxes[i + 1]['y'] + 0.5 for i in range(2)), '갈래 행이 세로로 나란하지 않습니다')
        check(all(abs(b['x'] - boxes[0]['x']) <= 1 and abs(b['width'] - boxes[0]['width']) <= 1 for b in boxes), '갈래 행의 왼쪽 시작선과 폭이 같지 않습니다')
        check(all(abs(b['height'] - boxes[0]['height']) <= 1 for b in boxes), '갈래 행 높이가 같지 않습니다')
        check(rows[1].inner_text().startswith('쓴 부분만') and '약 ' in rows[1].inner_text(), '쓴 부분만 행에 예상 크기가 없습니다')
        check(rows[2].inner_text().strip() == 'XML만', 'XML만 행에 크기가 보입니다')
        for r in rows:
            check(r.evaluate('el => el.querySelector("strong").getBoundingClientRect().height') > 0 and r.evaluate(LINES_JS) <= 1, '갈래 행 글이 꺾이거나 보이지 않습니다')
        check([r.get_attribute('aria-checked') for r in rows] == ['true', 'false', 'false'], '처음에는 전체만 골라져 있어야 합니다')
        check(page.evaluate('() => document.activeElement.textContent.trim()') == '받기', '열린 뒤 첫 초점이 받기가 아닙니다')
        check_dialog_fits(page, '기본')
        page.screenshot(path=str(ctx['out'] / f'premiere-mode-full-{ctx["width"]}.png'))
        names = lambda: [box(r.locator('strong'))['x'] for r in rows]
        starts = names()
        rows[1].click()
        starts += names()
        rows[0].hover()
        page.wait_for_timeout(150)
        marks = radios(page).locator('.radio')
        check(marks.count() == 3 and radios(page).locator('.radio.on').count() == 1 and rows[1].locator('.radio.on').count() == 1, f'고른 행에만 켜진 라디오 표시가 있어야 합니다: 표시 {marks.count()}개')
        mark = box(rows[1].locator('.radio'))
        cy = mark['y'] + mark['height'] / 2
        around = pixel(page, mark['x'] - 4, cy)
        for part, x in (('고리', mark['x']), ('점', mark['x'] + mark['width'] / 2)):
            ratio = contrast(pixel(page, x, cy), around)
            check(ratio >= 3, f'켜진 라디오 {part}의 이웃 색 대비가 3:1보다 낮습니다: {ratio:.2f}')
        page.screenshot(path=str(ctx['out'] / f'premiere-mode-hover-{ctx["width"]}.png'))
        page.mouse.move(2, 2)
        page.wait_for_timeout(150)
        check([r.get_attribute('aria-checked') for r in rows] == ['false', 'true', 'false'], '쓴 부분만을 눌러도 고르지 않습니다')
        check(rows[1].evaluate(FOCUSED), '고른 라디오에 초점이 있어야 합니다')
        check_dialog_fits(page, '쓴 부분만')
        page.screenshot(path=str(ctx['out'] / f'premiere-mode-trimmed-{ctx["width"]}.png'))
        page.keyboard.press('ArrowDown')
        check([r.get_attribute('aria-checked') for r in rows] == ['false', 'false', 'true'] and rows[2].evaluate(FOCUSED), '아래 화살표가 XML만으로 옮기지 않습니다')
        check(pop.get_by_role('button', name='받기').is_enabled(), '갈래를 골랐는데 받기가 꺼집니다')
        check_dialog_fits(page, 'XML만')
        page.screenshot(path=str(ctx['out'] / f'premiere-mode-xml-{ctx["width"]}.png'))
        starts += names()
        check(max(starts) - min(starts) <= 0.5, f'고른 갈래에 따라 이름 시작 x가 다릅니다: {starts}')
        page.keyboard.press('ArrowDown')
        check(rows[0].get_attribute('aria-checked') == 'true', '아래 화살표가 끝에서 처음으로 돌지 않습니다')
        rows[1].click()
        page.keyboard.press('Escape')
        check(dialog(page).count() == 0, 'Esc가 팝오버를 닫지 않습니다')
        page.get_by_role('button', name=BUTTON).click()
        radios(page).wait_for()
        check(row(page, '전체').get_attribute('aria-checked') == 'true' and row(page, '쓴 부분만').get_attribute('aria-checked') == 'false', '다시 열었을 때 전체가 아닙니다')

    def start_by_mode(page, ctx):
        asked = []

        def serve(route):
            asked.append(route.request.url)
            route.fulfill(status=200, body=b'PK' + b'0' * 5000, headers={'content-type': 'application/zip', 'content-disposition': 'attachment; filename="ok.zip"'})

        page.route(ZIP_URL, serve)
        target = project('게임 숏츠 #14 보스전')
        for mode, label in (('full', '전체'), ('trimmed', '쓴 부분만'), ('xml', 'XML만')):
            button = opened(page, target)
            row(page, label).click()
            if mode == 'xml':
                page.keyboard.press('Enter')
                check(dialog(page).count() == 1 and row(page, label).get_attribute('aria-checked') == 'true', '라디오에서 Enter가 팝오버를 닫거나 선택을 바꿉니다')
                page.keyboard.press('Tab')
                page.keyboard.press('Tab')
                check(dialog(page).get_by_role('button', name='받기').evaluate(FOCUSED), '라디오 다음 Tab 둘이 받기가 아닙니다')
                with page.expect_download():
                    page.keyboard.press('Enter')
            else:
                with page.expect_download():
                    dialog(page).get_by_role('button', name='받기').click(no_wait_after=True)
            check(len(asked) > 0 and asked[-1].endswith(f'/premiere_export.zip?mode={mode}'), f'{label}을 골랐는데 받기 주소가 다릅니다: {asked[-1:]}')
            check(dialog(page).count() == 0 and button.evaluate(FOCUSED), f'{label} 받기 뒤 팝오버가 닫히지 않거나 초점이 돌아오지 않습니다')
        check(len(asked) == 3, f'받기 요청 수가 셋이 아닙니다: {len(asked)}')

    def zip_fail(page, ctx):
        page.route(ZIP_URL, json_route(500, {'error': 'ffmpeg failed'}))
        button = opened(page, project('게임 숏츠 #14 보스전'))
        pop = dialog(page)
        radios(page).wait_for()
        pop.get_by_role('button', name='받기').click()
        pop.get_by_role('button', name='다시 시도').wait_for(timeout=1000)
        check(pop.get_by_text('내려받기에 실패했어요').count() == 1, '받기 실패 안내가 없습니다')
        check(pop.get_by_role('button', name='다시 시도').evaluate(FOCUSED), '받기 실패 뒤 초점이 다시 시도가 아닙니다')
        status = page.locator('.ptop [role="status"][aria-live="polite"]')
        check('시작했어요' not in status.inner_text(), '받기가 실패했는데 시작했다고 알립니다')
        check(page.locator('iframe').count() == 0, '쓴 iframe이 남아 있습니다')
        check_dialog_fits(page, '받기 실패')
        page.screenshot(path=str(ctx['out'] / f'premiere-zip-fail-{ctx["width"]}.png'))
        page.unroute(ZIP_URL)
        page.route(ZIP_URL, lambda route: route.fulfill(status=200, body=b'PK' + b'0' * 5000, headers={'content-type': 'application/zip', 'content-disposition': 'attachment; filename="ok.zip"'}))
        with page.expect_download():
            pop.get_by_role('button', name='다시 시도').click(no_wait_after=True)
        check(dialog(page).count() == 0 and button.evaluate(FOCUSED), '다시 시도가 통한 뒤 팝오버가 닫히지 않거나 초점이 돌아오지 않습니다')

    def resize_18(page, ctx):
        button = opened(page, project('게임 숏츠 #14 보스전'))
        page.set_viewport_size({'width': 360, 'height': 800})
        page.wait_for_timeout(300)
        check(dialog(page).count() == 1, '좁은 폭으로 바꾸자 팝오버가 사라집니다')
        check_dialog_fits(page, '좁은 폭')
        check_inside_window(page, button, '좁은 폭의 머리 단추')
        page.set_viewport_size({'width': ctx['width'], 'height': 800})
        page.wait_for_timeout(300)
        check(dialog(page).count() == 1, '넓은 폭으로 돌아오자 팝오버가 사라집니다')
        check_dialog_fits(page, '다시 넓은 폭')
        check(button.get_attribute('aria-expanded') == 'true', '창 크기를 바꾼 뒤 aria-expanded가 달라졌습니다')

    def download(page, ctx):
        target = project('다운로드 확인', slates=False)
        button = opened(page, target)
        pop = dialog(page)
        radios(page).wait_for()
        with page.expect_download() as info:
            pop.get_by_role('button', name='받기').click(no_wait_after=True)
        got = info.value
        check(got.suggested_filename == '다운로드 확인.zip', f'받는 파일 이름이 다릅니다: {got.suggested_filename}')
        check(dialog(page).count() == 0, '받기를 누른 뒤 팝오버가 닫히지 않습니다')
        check(button.evaluate(FOCUSED), '받기를 누른 뒤 초점이 머리 단추로 돌아가지 않습니다')
        status = page.locator('.ptop [role="status"][aria-live="polite"]')
        check('시작했어요' in status.inner_text(), f'시작을 알리는 글이 없습니다: {status.inner_text()!r}')
        data = Path(got.path()).read_bytes()
        check(data[:2] == b'PK' and len(data) > 100000, f'받은 파일이 zip이 아닙니다: {len(data)}바이트')
        check(page.url.startswith(f'{server.url}/p/'), '받기가 화면을 옮겼습니다')

    def existing_popover(page, ctx):
        used = project('라이브러리 확인', slates=False, category='라이브러리 확인')
        page.goto(f'{server.url}/library?scope={used["category_id"]}')
        page.locator('.src-row').first.wait_for()
        opener = page.get_by_role('button', name='사용한 원본 내려받기')
        page.wait_for_function('() => [...document.querySelectorAll(".lib-bar button")].some(b => b.textContent === "사용한 원본 내려받기" && !b.disabled)')
        opener.click()
        pop = page.get_by_role('dialog', name='사용한 원본 내려받기')
        pop.get_by_text('원본 7개').wait_for()
        check(pop.evaluate('el => el.className') == 'pop download-confirm', '기존 팝오버 클래스가 달라졌습니다')
        check(pop.locator('p.meta').inner_text() == '브라우저가 여러 파일 내려받기를 물으면 허용해 주세요', '기존 팝오버 안내가 달라졌습니다')
        check([b.inner_text() for b in pop.locator('.pop-foot .btn').all()] == ['취소', '내려받기'], '기존 팝오버 단추가 달라졌습니다')
        check(pop.get_by_role('button', name='내려받기').evaluate(FOCUSED), '기존 팝오버의 첫 초점이 내려받기가 아닙니다')
        page.keyboard.press('Escape')
        check(page.get_by_role('dialog').count() == 0 and opener.evaluate(FOCUSED), '기존 팝오버가 Esc로 닫히지 않거나 초점이 돌아오지 않습니다')
        opener.click()
        pop.get_by_text('원본 7개').wait_for()
        page.mouse.click(5, 400)
        check(page.get_by_role('dialog').count() == 0, '기존 팝오버가 바깥 클릭으로 닫히지 않습니다')
        opener.click()
        pop.get_by_text('원본 7개').wait_for()
        page.screenshot(path=str(ctx['out'] / f'existing-download-popover-{ctx["width"]}.png'))

    for name, fn, widths, allow in [
        ('premiere-header', header, [1440, 1025, 360], ()),
        ('premiere-open', open_real, WIDTHS, OPEN),
        ('premiere-open-big', open_big, WIDTHS, OPEN),
        ('premiere-modes', modes, WIDTHS, OPEN),
        ('premiere-start-by-mode', start_by_mode, [1440], ()),
        ('premiere-loading', loading, WIDTHS, OPEN),
        ('premiere-error', error, WIDTHS, (*OPEN, FAILED_CONSOLE)),
        ('premiere-empty', empty, [1440], OPEN),
        ('premiere-blocked', blocked, [1440], OPEN),
        ('premiere-long-title', long_title, WIDTHS, OPEN),
        ('premiere-focus-14', focus_14, [1440], ()),
        ('premiere-keys-15', keys_15, [1440], OPEN),
        ('premiere-header-fit', header_fit, FIT_WIDTHS, ()),
        ('premiere-zip-fail', zip_fail, [1440], (*OPEN, FAILED_CONSOLE)),
        ('premiere-resize-18', resize_18, [1440], OPEN),
        ('premiere-download', download, [1440], ()),
        ('premiere-existing-popover', existing_popover, WIDTHS, OPEN),
    ]:
        probe.state(name, fn, widths=widths, themes=THEMES, allow=allow)
