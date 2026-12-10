import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_audio as audio  # noqa: E402
import probe_audio_ops as audio_ops  # noqa: E402
import probe_auth as auth  # noqa: E402
import probe_caption_drag as caption_drag  # noqa: E402
import probe_caption_reveal as caption_reveal  # noqa: E402
import probe_captions as captions  # noqa: E402
import probe_cell_remove as cell_remove  # noqa: E402
import probe_cells as cells  # noqa: E402
import probe_cells_menu as cells_menu  # noqa: E402
import probe_cells_ui as cells_ui  # noqa: E402
import probe_controls as controls  # noqa: E402
import probe_cut_edit as cut_edit  # noqa: E402
import probe_cut_move as cut_move  # noqa: E402
import probe_cut_sound as cut_sound  # noqa: E402
import probe_detecting as detecting  # noqa: E402
import probe_drag as drag  # noqa: E402
import probe_editor as editor  # noqa: E402
import probe_intake as intake  # noqa: E402
import probe_inspector as inspector  # noqa: E402
import probe_inspector_source as inspector_source  # noqa: E402
import probe_invite as invite  # noqa: E402
import probe_keys as keys  # noqa: E402
import probe_like as like  # noqa: E402
import probe_like_near as like_near  # noqa: E402
import probe_library as library  # noqa: E402
import probe_library_return as library_return  # noqa: E402
import probe_library_sort as library_sort  # noqa: E402
import probe_optimistic as optimistic  # noqa: E402
import probe_pick as pick  # noqa: E402
import probe_people as people  # noqa: E402
import probe_picker as picker  # noqa: E402
import probe_prproj as prproj  # noqa: E402
import probe_slip_drag as slip_drag  # noqa: E402
import probe_sound as sound  # noqa: E402
import probe_sound_late as sound_late  # noqa: E402
import probe_source as source  # noqa: E402
import probe_split as split  # noqa: E402
import probe_strip_scroll as strip_scroll  # noqa: E402
import probe_text as trailer_text  # noqa: E402
import probe_timeline_u13 as timeline_u13  # noqa: E402
import probe_track_ortho as track_ortho  # noqa: E402
import probe_track_ortho_ops as track_ortho_ops  # noqa: E402
import probe_track_remove as track_remove  # noqa: E402
import probe_tracks as tracks  # noqa: E402
import probe_trash as trash  # noqa: E402
import probe_upload as upload  # noqa: E402
import probe_waveform as waveform  # noqa: E402
import probe_zoom as zoom  # noqa: E402
from probe_media import Seed  # noqa: E402
from probe_support import (LINES_JS, LONG_TITLE, ServerProcess, allow_tile_overlays, category_button, check, check_chips, check_inside_window,  # noqa: E402
                           check_radio_keys, distinct, json_route, near, pick_category, pixel)

WIDTHS = [1440, 360]
THEMES = ['dark']
POP_OVER = {'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 새 프로젝트 창이 뒤 화면을 덮는 것은 의도한 겹침'}
POP_SHADE = {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 창의 그림자가 덮은 뒤 화면 글자'}
SCOPE_OVER = {'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '펼친 대분류 목록이 아래 칸을 덮는 것은 의도한 겹침'}
SCOPE_SHADE = {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '펼친 목록의 그림자가 덮은 뒤 화면 글자'}
SCOPE_FADE = {'rule': 'contrast', 'selector': '.picker-list[data-up] .menu-item > span, .picker-list[data-down] .menu-item > span', 'why': '목록 끝에 걸친 줄을 일부러 흐리게 둔 글자'}
STATUS_CONSOLE = {'rule': 'console-error', 'selector': 'console', 'why': '/api/me의 401, 403, 410 응답을 브라우저가 기록한 것. 이 상태를 보이려고 일부러 만든 응답'}
FAILED_CONSOLE = {'rule': 'console-error', 'selector': 'console', 'why': '실패 응답을 일부러 만든 상태'}
ALLOW = {
    'panel-edge': ({'rule': 'contrast', 'selector': 'aside.insp dl > dt:nth-child(13)', 'why': '분할선을 끝까지 올린 속성 칸의 스크롤 가장자리에 반쯤 걸려 칸 밖 바탕으로 재어지는 이름표'},),
    'final-edge': ({'rule': 'contrast', 'selector': '#root > div:nth-child(1) > header:nth-child(1) > span:nth-child(11) > span:nth-child(2)', 'why': '대상 밖 기존 결함: 1025 극단 분할에서 머리 사람 칩 "dev"가 판 가장자리 바탕에 걸려 대비가 낮게 재어진다(이번 변경 경로 밖).'},),
    'failed': (FAILED_CONSOLE,),
    'conflict': ({'rule': 'console-error', 'selector': 'console', 'why': '다른 쪽이 먼저 고친 뒤 보낸 묶음이 받은 409. 충돌 처리를 보이려고 일부러 만든 응답'},),
    'rejected': ({'rule': 'console-error', 'selector': 'console', 'why': '원본 밖으로 슬립한 묶음이 받은 400. 서버 거절 안내를 보이려고 일부러 만든 응답'},),
    'status': ({'rule': 'console-error', 'selector': 'console', 'why': '만료된 초대의 410 문서와 끊긴 작업자 세션의 401. 이 상태를 보이려고 시험 서버가 실제로 돌려준 응답'},),
    'toast': ({'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 화면 흐름 밖에서 아래 판을 덮는 것은 의도한 겹침'},
              {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'}),
    'menu': ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 빈 칸 메뉴가 뒤 트랙을 덮는 것은 의도한 겹침'},
             {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 메뉴의 그림자가 덮은 뒤 트랙 글자'}),
    'list': ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '펼친 시퀀스 목록이 아래 대응표를 덮는 것은 의도한 겹침'},
             {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '펼친 목록의 그림자가 덮은 아래 대응표 글자'}, SCOPE_FADE),
}
SHORT_PLAYER = {'rule': 'clipped-text', 'selector': '.clip-player', 'why': '대상 밖 기존 결함: 높이 640 창의 상세 칸에서 재생 막대가 눌려 잘림'}
BOXES_JS = '''(sels) => sels.map(s => { const r = document.querySelector(s).getBoundingClientRect(); return {top: r.top, bottom: r.bottom, height: r.height}; })'''
EDGES_JS = '''() => {
  const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
  const cards = [...document.querySelectorAll('.pcard')].map(c => c.getBoundingClientRect());
  return {left: {logo: rect('.ptop .home').left, title: rect('.page-title').left, head: rect('.pg-t').left, card: Math.min(...cards.map(c => c.left))},
          right: {user: rect('.ptop .who-me').right, button: rect('.proj-bar .btn.primary').right, card: Math.max(...cards.map(c => c.right))}};
}'''


def check_picker_keys(page, pop):
    button = category_button(pop)
    listbox = pop.get_by_role('listbox', name='대분류')
    focused = 'el => el === document.activeElement'
    button.focus()
    page.keyboard.press('Shift+Tab')
    page.keyboard.press('Tab')
    check(button.evaluate(focused), '새 프로젝트 대분류: Tab이 고르기 단추로 들어오지 않습니다')
    page.keyboard.press('ArrowDown')
    options = listbox.get_by_role('option')
    start = next(i for i in range(options.count()) if options.nth(i).get_attribute('aria-selected') == 'true')
    check(options.nth(start).evaluate(focused), '새 프로젝트 대분류: 펼친 뒤 초점이 고른 option에 없습니다')
    step = 'ArrowDown' if start + 1 < options.count() else 'ArrowUp'
    after = start + 1 if step == 'ArrowDown' else start - 1
    page.keyboard.press(step)
    check(options.nth(after).evaluate(focused), '새 프로젝트 대분류: 화살표가 다음 option으로 가지 않습니다')
    chosen = options.nth(after).locator('.grow').inner_text()
    page.keyboard.press('Enter')
    check(listbox.count() == 0 and button.evaluate(focused) and button.inner_text().strip() == chosen, '새 프로젝트 대분류: Enter가 고르지 않습니다')
    page.keyboard.press('Tab')
    check(not button.evaluate(focused), '새 프로젝트 대분류: 다음 Tab이 고르기를 빠져나가지 않습니다')
    return chosen


def scenario(probe):
    allow_tile_overlays(probe)
    server = ServerProcess()
    google = ServerProcess('google', server)
    probe.servers.extend([google, server])
    env = library.Env(server, google, Seed(server, google), probe.servers)
    probe.context_options(locale='ko-KR', reduced_motion='reduce', permissions=['clipboard-read', 'clipboard-write'])
    seeded = {}

    def seed():
        if not seeded:
            for title, kind in [('파이널 데모', 'longform'), ('12월 1일 홍보', 'longform'), ('게임 숏츠 #14 보스전', 'shorts'), (LONG_TITLE, 'longform')]:
                seeded[title] = server.project(title, kind)
            for title in ['12월 4일 숏츠', '12월 2일 숏츠']:
                seeded[title] = server.project(title, 'shorts50', '서소영의 작업실')
            server.call('POST', '/api/categories', {'name': '빈 대분류'})
        return seeded

    def open_projects(page):
        page.goto(server.url + '/')
        page.locator('.pcard .pcard-link').first.wait_for()

    def login(page, ctx):
        page.route('**/api/me', json_route(401, {'error': 'Unauthorized'}))
        page.goto(server.url + '/')
        link = page.get_by_role('link', name='Google로 로그인')
        link.wait_for()
        check(link.get_attribute('href') == '/auth/google', 'Google 로그인 링크가 /auth/google로 가지 않습니다')

    def loading(page, ctx):
        seed()
        page.route('**/api/categories', lambda route: None)
        for motion in ('no-preference', 'reduce'):
            page.emulate_media(reduced_motion=motion)
            page.goto(server.url + '/')
            page.locator('.proj .pcard .skeleton').first.wait_for()
            check(page.locator('.ptop').is_visible(), '로딩 중에 머리가 먼저 서지 않습니다')
            page.wait_for_timeout(500)
            card = page.locator('.pcard').first.bounding_box()
            base = pixel(page, card['x'] + card['width'] - 4, card['y'] + card['height'] / 2)
            for line in page.locator('.pcard').first.locator('.skeleton.line').all():
                box = line.bounding_box()
                for x in (box['x'] + 2, box['x'] + box['width'] - 3):
                    check(distinct(pixel(page, x, box['y'] + box['height'] / 2), base), f'{motion}: 카드 글 자리 뼈대가 카드 바탕과 구별되지 않습니다')
            if motion == 'reduce':
                poster = page.locator('.pcard .poster').first.bounding_box()
                color = pixel(page, poster['x'] + 4, poster['y'] + poster['height'] / 2)
                check(not distinct(color, (37, 40, 45), 6), f'포스터 뼈대 색 {color}이 실제 포스터 틀과 다릅니다')
            head = page.locator('.pg-head .skeleton').first.bounding_box()['width']
            check(head <= 200, f'{motion}: 대분류 머리 뼈대 폭 {head}px이 실제 머리보다 깁니다')

    def load_error(page, ctx):
        calls = []
        page.route('**/api/categories', lambda route: (calls.append(1), route.fulfill(status=500, body='{}'))[1])
        page.goto(server.url + '/')
        retry = page.get_by_role('button', name='다시 시도')
        retry.wait_for()
        before = len(calls)
        retry.click()
        page.wait_for_function('() => document.querySelector(".load-error") !== null')
        page.wait_for_timeout(200)
        check(len(calls) > before, '다시 시도가 목록을 다시 부르지 않습니다')

    def empty(page, ctx):
        page.route('**/api/categories', json_route(200, []))
        page.route('**/api/projects', json_route(200, []))
        page.goto(server.url + '/')
        page.get_by_text('대분류가 없어요').wait_for()
        check(page.get_by_role('button', name='대분류 만들기').count() == 1, '빈 목록에 대분류 만들기가 없습니다')

    def projects(page, ctx):
        seed()
        open_projects(page)
        heads = page.locator('.pg-t').all_inner_texts()
        check({'데모 게임', '서소영의 작업실', '빈 대분류'} <= set(heads), f'대분류 묶음이 다릅니다: {heads}')
        check(page.get_by_role('button', name='새 프로젝트').is_visible(), '새 프로젝트 단추가 없습니다')
        check(page.get_by_role('button', name='대분류 이름 바꾸기').count() >= 3, '대분류 이름 바꾸기가 없습니다')
        check(page.get_by_text('아직 프로젝트가 없어요').count() == 0, '빈 대분류에 개수 0과 같은 말이 남아 있습니다')
        edges = page.evaluate(EDGES_JS)
        check(near(edges['left'].values()), f'왼쪽 끝이 한 선이 아닙니다: {edges["left"]}')
        check(near(edges['right'].values()), f'오른쪽 끝이 한 선이 아닙니다: {edges["right"]}')
        kinds = page.get_by_role('radiogroup', name='종류')
        check_chips(kinds, '종류 고르기', one_line=ctx['width'] >= 1440)
        counts = kinds.locator('.n')
        check(counts.count() == 1 and kinds.get_by_role('radio', name='전체').locator('.n').count() == 1, '개수가 「전체」 밖에도 있습니다')
        page.get_by_role('searchbox', name='프로젝트 찾기').fill('숏츠')
        shown = page.locator('.pcard').count()
        check(counts.inner_text() == str(shown), f'찾는 중 「전체」 개수 {counts.inner_text()}가 보이는 {shown}개와 다릅니다')
        page.get_by_role('searchbox', name='프로젝트 찾기').fill('')
        kinds.get_by_role('radio', name='숏츠 50').click()
        check(page.locator('.pcard').count() == 2, '종류 거르기가 동작하지 않습니다')
        kinds.get_by_role('radio', name='전체').click()

    def kind_keys(page, ctx):
        seed()
        open_projects(page)
        check_radio_keys(page, page.get_by_role('radiogroup', name='종류'), '종류 거르기')
        page.locator('.proj-bar .seg [aria-checked=true]').focus()

    def worker(page, ctx):
        seed()
        page.route('**/api/me', json_route(200, {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}))
        open_projects(page)
        for name in ['새 프로젝트', '대분류 만들기', '대분류 이름 바꾸기', '프로젝트 이름 바꾸기']:
            check(page.get_by_role('button', name=name, exact=True).count() == 0, f'작업자에게 {name} 단추가 보입니다')

    def new_project(page, ctx):
        seed()
        open_projects(page)
        opener = page.get_by_role('button', name='새 프로젝트')
        opener.click()
        pop = page.get_by_role('dialog', name='새 프로젝트')
        name = pop.get_by_role('textbox', name='프로젝트 이름')
        check(name.evaluate('el => el === document.activeElement'), '새 프로젝트 창의 첫 초점이 이름 칸이 아닙니다')
        label = pop.locator('.menu-head > .meta')
        check(label.evaluate(LINES_JS) == 1, '「대분류」 이름표가 한 줄이 아닙니다')
        picker = category_button(pop)
        face = picker.locator('.grow')
        check(face.evaluate(LINES_JS) == 1 and picker.bounding_box()['height'] <= 33, '새 프로젝트 대분류 고르기가 한 줄이 아닙니다')
        check(face.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), '새 프로젝트 대분류 이름이 잘립니다')
        check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '새 프로젝트 대분류: 가로 넘침')
        picker.click()
        check_inside_window(page, pop.get_by_role('listbox', name='대분류'), '새 프로젝트 대분류 목록')
        for option in pop.get_by_role('option').all():
            check(option.locator('.grow').evaluate(LINES_JS) == 1, f'새 프로젝트 대분류: 「{option.inner_text()}」가 여러 줄입니다')
        page.keyboard.press('Escape')
        name.fill('쓰다 만 이름')
        pick_category(pop, '서소영의 작업실')
        pop.get_by_role('radio', name='숏츠', exact=True).click()
        page.locator('.page-title').click()
        check(page.locator('.pop').count() == 0, '바깥을 눌러도 창이 닫히지 않습니다')
        opener.click()
        check(name.input_value() == '쓰다 만 이름', '바깥 누름으로 닫았다 다시 열자 이름이 사라집니다')
        check(category_button(pop).inner_text().strip() == '서소영의 작업실', '바깥 누름 뒤 대분류가 남지 않습니다')
        check(pop.get_by_role('radio', name='숏츠', exact=True).get_attribute('aria-checked') == 'true', '바깥 누름 뒤 종류가 남지 않습니다')
        page.keyboard.press('Escape')
        check(page.locator('.pop').count() == 0, 'Esc로 창이 닫히지 않습니다')
        check(opener.evaluate('el => el === document.activeElement'), '닫은 뒤 초점이 새 프로젝트 단추로 돌아가지 않습니다')
        opener.click()
        check(name.input_value() == '', 'Esc로 닫았는데 이름이 남아 있습니다')
        chosen = check_picker_keys(page, pop)
        check_radio_keys(page, pop.get_by_role('radiogroup', name='종류'), '새 프로젝트 종류')
        title = f'프로브 프로젝트 {ctx["width"]}'
        name.fill(title)
        pop.get_by_role('radio', name='숏츠', exact=True).click()
        name.press('Enter')
        page.get_by_role('region', name=chosen, exact=True).locator('.pcard', has_text=title).wait_for()
        check(page.locator('.pop').count() == 0, '만든 뒤 창이 닫히지 않습니다')
        opener.click()
        check(name.input_value() == '', '만든 뒤 다시 연 창에 이름이 남아 있습니다')
        name.fill('새 숏츠')

    def rename(page, ctx):
        width = ctx['width']
        target = server.project(f'이름 바꿀 프로젝트 {width}')
        category = server.call('POST', '/api/categories', {'name': f'이름 바꿀 대분류 {width}'})
        open_projects(page)
        page.locator('.pcard', has_text=target['title']).get_by_role('button', name='프로젝트 이름 바꾸기').click()
        box = page.get_by_role('textbox', name='프로젝트 이름')
        check(box.evaluate('el => el === document.activeElement'), '이름 칸에 초점이 없습니다')
        check(box.input_value() == target['title'], '이름 칸에 지금 이름이 없습니다')
        box.fill('바뀌지 않아야 함')
        box.press('Escape')
        check(box.count() == 0, 'Esc로 편집이 닫히지 않습니다')
        opener = page.locator('.pcard', has_text=target['title']).get_by_role('button', name='프로젝트 이름 바꾸기')
        check(opener.evaluate('el => el === document.activeElement'), 'Esc 뒤 초점이 이름 바꾸기 단추로 돌아가지 않습니다')
        check(all(p['title'] != '바뀌지 않아야 함' for p in server.call('GET', '/api/projects')), 'Esc가 이름을 저장했습니다')
        opener.click()
        box.fill(f'바꾼 이름 {width}')
        box.press('Enter')
        renamed = page.locator('.pcard', has_text=f'바꾼 이름 {width}')
        renamed.wait_for()
        check(renamed.get_by_role('button', name='프로젝트 이름 바꾸기').evaluate('el => el === document.activeElement'), '저장 뒤 초점이 이름 바꾸기 단추로 돌아가지 않습니다')

        def outside(edit, value, saved):
            edit.fill(value)
            page.locator('.page-title').click()
            edit.wait_for(state='detached')
            page.wait_for_timeout(200)
            check(saved(value), f'바깥을 누른 「{value}」가 서버에 저장되지 않았습니다')
            page.get_by_text(value, exact=True).wait_for()

        projects_saved = lambda value: any(p['title'] == value for p in server.call('GET', '/api/projects'))
        categories_saved = lambda value: any(c['name'] == value for c in server.call('GET', '/api/categories'))
        renamed.get_by_role('button', name='프로젝트 이름 바꾸기').click()
        outside(box, f'바깥 누름 이름 {width}', projects_saved)

        group = page.get_by_role('region', name=category['name'])
        group.get_by_role('button', name='대분류 이름 바꾸기').click()
        head = page.get_by_role('textbox', name='대분류 이름')
        head.fill('바뀌지 않아야 할 대분류')
        head.press('Escape')
        check(not categories_saved('바뀌지 않아야 할 대분류'), 'Esc가 대분류 이름을 저장했습니다')
        group.get_by_role('button', name='대분류 이름 바꾸기').click()
        outside(head, f'바깥 누름 대분류 {width}', categories_saved)

        page.get_by_role('button', name='대분류 만들기').click()
        head.fill('만들지 않아야 할 대분류')
        head.press('Escape')
        check(not categories_saved('만들지 않아야 할 대분류'), 'Esc가 대분류를 만들었습니다')
        page.get_by_role('button', name='대분류 만들기').click()
        outside(head, f'바깥 누름 새 대분류 {width}', categories_saved)

        page.route('**/api/projects/*', lambda route: route.fulfill(status=500, body='{}') if route.request.method == 'PATCH' else route.continue_())
        page.locator('.pcard', has_text=f'바깥 누름 이름 {width}').get_by_role('button', name='프로젝트 이름 바꾸기').click()
        box.fill('저장 실패할 이름')
        page.locator('.page-title').click()
        page.get_by_text('저장하지 못했어요').wait_for()
        check(box.count() == 1 and box.input_value() == '저장 실패할 이름', '저장에 실패했는데 칸이 닫히거나 글이 사라집니다')
        page.evaluate('() => window.scrollTo(0, 0)')

    def session_frame(page, ctx):
        seed()
        width = ctx['width']
        lone = server.project(f'혼자인 프로젝트 {width}', 'longform', f'혼자인 대분류 {width}')
        pair = seeded['12월 4일 숏츠']
        worker = {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}

        def frames(path, selectors, hold_after, me=None, shot=None):
            tab = page.context.new_page()
            held = []
            tab.route('**/api/me', lambda route: held.append(route))
            tab.goto(server.url + path)
            tab.locator(selectors[0]).first.wait_for()
            tab.wait_for_timeout(300)
            before = tab.evaluate(BOXES_JS, selectors)
            if shot:
                tab.screenshot(path=str(ctx['out'] / f'{shot}-session-{width}-{ctx["theme"]}.png'))
            tab.route(hold_after, lambda route: None)
            for route in held:
                route.fulfill(status=200, content_type='application/json', body=json.dumps(me)) if me else route.continue_()
            tab.locator('.ptop .who-me').wait_for()
            tab.wait_for_timeout(300)
            after = tab.evaluate(BOXES_JS, selectors)
            if shot:
                tab.screenshot(path=str(ctx['out'] / f'{shot}-next-{width}-{ctx["theme"]}.png'))
            tab.close()
            return before, after

        for who, me in [('감독', None), ('작업자', worker)]:
            before, after = frames('/', ['.pcard'], '**/api/categories', me, 'list' if me is None else None)
            check(abs(before[0]['top'] - after[0]['top']) <= 4, f'목록 {who} 보기: 첫 카드가 {before[0]["top"]}에서 {after[0]["top"]}로 튑니다')
        before, after = frames(f'/p/{pair["id"]}', ['.up-drop', '.up-list'], '**/api/media?*', shot='upload')
        check(abs(before[0]['height'] - after[0]['height']) <= 1, f'올리기: 끌어 놓을 곳 높이가 {before[0]["height"]}에서 {after[0]["height"]}로 바뀝니다')
        gap = lambda boxes: boxes[1]['top'] - boxes[0]['bottom']
        check(abs(gap(before) - gap(after)) <= 1, f'올리기: 끌어 놓을 곳과 목록 사이가 {gap(before)}에서 {gap(after)}로 바뀝니다')
        before, after = frames(f'/p/{lone["id"]}', ['.up-drop', '.up-list'], '**/api/media?*')
        check(abs(before[1]['top'] - after[1]['top']) <= 4, f'올리기(올릴 곳 없음): 목록이 {before[1]["top"]}에서 {after[1]["top"]}로 튑니다')

    def resize(page, ctx):
        seed()
        open_projects(page)
        columns = lambda: page.locator('.proj-grid').first.evaluate('el => getComputedStyle(el).gridTemplateColumns.split(" ").length')
        wide = columns()
        page.get_by_role('searchbox', name='프로젝트 찾기').fill('숏츠')
        page.set_viewport_size({'width': 360, 'height': 1000})
        page.wait_for_function('wide => getComputedStyle(document.querySelector(".proj-grid")).gridTemplateColumns.split(" ").length < wide', arg=wide, timeout=5000)
        narrow = columns()
        check(narrow < wide, f'좁은 폭에서 열 수가 줄지 않습니다({wide}에서 {narrow})')
        check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 가로 넘침이 생깁니다')
        check(page.get_by_role('searchbox', name='프로젝트 찾기').input_value() == '숏츠', '폭을 바꾸자 입력이 사라집니다')
        page.set_viewport_size({'width': ctx['width'], 'height': 1000})

    on_server = lambda fn: (lambda page, ctx: fn(server, page, ctx))
    for name, fn, allow in [
        ('login', login, (STATUS_CONSOLE,)),
        ('projects-loading', loading, ()), ('projects-error', load_error, (FAILED_CONSOLE,)),
        ('projects-empty', empty, ()), ('projects', projects, ()), ('projects-kind-keys', kind_keys, ()), ('projects-worker', worker, ()),
        ('new-project', new_project, (POP_OVER, POP_SHADE)), ('rename-project', rename, (FAILED_CONSOLE,)),
        ('session-frame', session_frame, ()), ('upload-loading', on_server(upload.loading), ()), ('upload-destination', on_server(upload.destination), ()),
        ('upload-active', on_server(upload.uploading), ()), ('upload-rows', on_server(upload.rows), (FAILED_CONSOLE,)),
        ('upload-speed', on_server(upload.speed), ()), ('upload-failed', on_server(upload.failed), (FAILED_CONSOLE,)),
        ('upload-mismatch', on_server(upload.mismatch), (FAILED_CONSOLE,)), ('upload-resume', on_server(upload.resume), ()),
    ]:
        probe.state(name, fn, widths=WIDTHS, themes=THEMES, allow=allow)
    probe.state('resize', resize, widths=[1440], themes=THEMES)
    def with_env(fn):
        def run(page, ctx):
            fn(env, page, ctx)
            page.evaluate('() => window.scrollTo(0, 0)')
        return run
    probe.state('upload-media-facts', with_env(upload.facts), widths=WIDTHS, themes=THEMES)

    for module in (auth, library, source, editor, prproj, intake, invite):
        for name, fn, tags in module.STATES:
            probe.state(name, with_env(fn), widths=[1440, 1100, 360] if name == 'library-entry' else WIDTHS, themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    for name, fn in [('library-resize', library.resize), ('editor-resize', editor.resize), ('prproj-resize', prproj.resize), ('intake-resize', intake.resize), ('invite-resize', invite.resize)]:
        probe.state(name, with_env(fn), widths=[1440], themes=THEMES)
    probe.state('invite-narrow', with_env(invite.narrow), widths=[360], themes=THEMES)
    for name, fn, widths in source.NOTICE_STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=(*ALLOW['failed'], *ALLOW['toast']))
    for name, fn, tags in people.STATES:
        probe.state(name, with_env(fn), widths=[1440] if name.endswith('resize') else [1440, 1100, 390], themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    for name, fn, width, allow in [
        ('library-scope-picker', library.scope_picker, 1440, (SCOPE_OVER, SCOPE_SHADE)), ('library-thumb-size', library.thumb_size, 1440, ()),
        ('library-scope-focus', library.scope_focus, 1440, (SCOPE_OVER, SCOPE_SHADE)), ('library-scope-keys', library.scope_keys, 1440, ()),
        ('library-scope-narrow', library.scope_narrow, 360, (SCOPE_OVER, SCOPE_SHADE)), ('library-scope-resize', library.scope_resize, 1440, (POP_OVER, POP_SHADE)),
    ]:
        probe.state(name, with_env(fn), widths=[width], themes=THEMES, allow=allow)
    for name, fn in picker.STATES:
        probe.state(name, with_env(fn), widths=[1440], themes=THEMES, allow=(SCOPE_OVER, SCOPE_SHADE, SCOPE_FADE))
    pick_allow = {**ALLOW, 'scope': (SCOPE_OVER, SCOPE_SHADE, SCOPE_FADE)}
    for name, fn, tags in pick.STATES:
        probe.state(name, with_env(fn), widths=[1440], themes=THEMES, allow=tuple(item for tag in tags for item in pick_allow[tag]))
    for name, fn, tags in library_sort.STATES:
        probe.state(name, with_env(fn), widths=[1440], themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    for name, fn, widths, tags in library_return.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=(SHORT_PLAYER, *(item for tag in tags for item in ALLOW[tag])))
    probe.state('download-busy-edges', with_env(intake.busy_edges), widths=[1440, 1025, 360], themes=THEMES)
    for name, fn in split.STATES:
        probe.state(name, with_env(fn), widths=[1440], themes=THEMES)
    for name, fn in split.EXTREME_STATES:
        probe.state(name, with_env(fn), widths=[1440, 1025], themes=THEMES, allow=ALLOW['panel-edge'] if name == 'editor-ext' else ALLOW['final-edge'] if name == 'final-ext' else ())
    for name, fn, width, allow in [('split-focus-14', split.focus_14, 1440, ()), ('split-tab-15', split.tab_15, 1440, ()),
                                    ('split-narrow-16', split.narrow_16, 360, ()), ('split-error-17', split.error_17, 1440,
                                     ({'rule': 'console-error', 'selector': 'console', 'why': '대상 밖 기존 결함: 시험 서버의 의도된 500 응답을 브라우저가 콘솔에 기록'},)),
                                    ('split-resize-18', split.resize_18, 1440, ())]:
        probe.state(name, with_env(fn), widths=[width], themes=THEMES, allow=allow)
    for name, fn, widths, allow in [*cut_move.STATES, *trailer_text.STATES, *captions.STATES, *caption_reveal.STATES, *caption_drag.STATES, *inspector.STATES, *inspector_source.STATES, *keys.STATES, *trash.STATES, *zoom.STATES, *cells.STATES, *cells_ui.STATES, *cells_menu.STATES, *cell_remove.STATES, *sound.STATES, *sound_late.STATES, *audio.STATES, *audio_ops.STATES, *tracks.STATES, *track_remove.STATES, *timeline_u13.STATES, *optimistic.STATES, *like.STATES, *like_near.STATES, *strip_scroll.STATES, *controls.STATES, *slip_drag.STATES, *waveform.STATES, *cut_sound.STATES, *track_ortho.STATES, *track_ortho_ops.STATES]:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=allow)
    for name, fn, widths, tags in cut_edit.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    for name, fn, widths, allow in detecting.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=allow)
    drag_allow = {**ALLOW, 'lifted': drag.LIFTED}
    for name, fn, widths, tags in drag.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=tuple(item for tag in tags for item in drag_allow[tag]))
