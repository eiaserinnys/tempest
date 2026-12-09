import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_editor as editor  # noqa: E402
import probe_final as final  # noqa: E402
import probe_bin as bin_probe  # noqa: E402
import probe_bin_review as bin_review  # noqa: E402
import probe_caption_reveal as caption_reveal  # noqa: E402
import probe_drawer as drawer  # noqa: E402
import probe_file_insert as file_insert  # noqa: E402
import probe_insert as insert  # noqa: E402
import probe_keys as keys  # noqa: E402
import probe_library as library  # noqa: E402
import probe_project_settings as project_settings  # noqa: E402
import probe_shorts as shorts  # noqa: E402
import probe_shorts_optimistic as optimistic  # noqa: E402
import probe_shorts_captions as captions  # noqa: E402
from probe_ink import shown, wait_cues  # noqa: E402
from probe_invite import worker_window  # noqa: E402
from probe_media import Seed  # noqa: E402
from probe_shorts_seed import Shorts  # noqa: E402
from probe_support import LONG_TITLE, ServerProcess, allow_tile_overlays, check, json_route  # noqa: E402

WIDTHS = [1440, 360]
THEMES = ['dark']
FAILED_CONSOLE = {'rule': 'console-error', 'selector': 'console', 'why': '실패 응답을 일부러 만든 상태'}
TOAST = ({'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 화면 흐름 밖에서 아래 판을 덮는 것은 의도한 겹침'},
         {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})
ALLOW = {
    'failed': (FAILED_CONSOLE,),
    'inspector-edge': ({'rule': 'contrast', 'selector': 'aside.insp dl > dt:nth-child(13)', 'why': '1025 폭에서 컷 속성 칸의 스크롤 가장자리에 잘려 칸 밖 바탕으로 재어지는 이름표. 종류 변경 전 코드에서도 같은 지적'},),
    'conflict': ({'rule': 'console-error', 'selector': 'console', 'why': '다른 쪽이 먼저 고쳤다는 409를 일부러 돌려준 상태'},),
    'toast': TOAST,
    'knob': ({'rule': 'overlap', 'selector': '.vstage .pv-text, .vstage .pv-text *', 'why': '끌어 옮긴 중심 손잡이가 영상 자막 위에 놓이는 것은 의도한 겹침'},),
    'veil': ({'rule': 'contrast', 'selector': '.vstage .pv-text, .vstage .pv-text *', 'why': '불러오기 실패 안내의 바탕막이 덮은 영상 자막'},),
    'scrolled': ({'rule': 'contrast', 'selector': '.src-grid .tile-label', 'why': '스크롤 칸 가장자리에서 잘려 아래 단추 자리로 재어지는 글자'},),
    'modal': ({'rule': 'overlap', 'selector': ':not(.modal, .modal *)', 'why': '열린 설정 창이 뒤 화면을 덮는 것은 의도한 겹침'},
              {'rule': 'contrast', 'selector': ':not(.modal, .modal *)', 'why': '열린 설정 창의 바탕막이 덮은 뒤 화면 글자'}),
    'dialog': ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 되돌리기 확인 창이 뒤 화면을 덮는 것은 의도한 겹침'},
               {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 확인 창의 그림자가 덮은 뒤 화면 글자'}),
}
OUT_OF_TARGET = {'bin-layout': ({'rule': 'contrast', 'selector': '.ed-main > .insp dt', 'why': '대상 밖 기존 결함: 편집기 1025 속성창 맨 아래에 반쯤 보이는 이름표'},)}

TOAST_IN_VIEW_JS = '''() => {
  const toast = document.querySelector('.toast').getBoundingClientRect();
  const head = document.querySelector('.ptop').getBoundingClientRect();
  return { top: Math.round(toast.top), bottom: Math.round(toast.bottom), head: Math.round(head.bottom), height: innerHeight, scrolled: scrollY };
}'''


def check_toast_in_view(page):
    page.get_by_text('저장하지 못해 되돌렸어요').wait_for()
    box = page.evaluate(TOAST_IN_VIEW_JS)
    check(box['scrolled'] > 0, '아래로 스크롤하지 않은 채 저장이 실패했습니다(시험 전제 깨짐)')
    check(box['top'] >= box['head'] and box['bottom'] <= box['height'], f'스크롤한 뒤 저장 실패 알림이 화면 밖에 있습니다({box})')
    check_on_top(page, page.locator('.toast'), '저장 실패 알림')
    close = page.locator('.toast').get_by_role('button', name='알림 닫기')
    check_on_top(page, close, '알림 닫기 단추')
    close.click()
    page.locator('.toast').wait_for(state='detached')


ON_TOP_JS = '''(el) => {
  const b = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
}'''


def check_on_top(page, locator, what):
    check(locator.evaluate(ON_TOP_JS), f'{what}이 다른 요소에 덮여 눌리지 않습니다')


def shorts_toast_scrolled(env, page, ctx):
    target = Shorts(env).project(ctx, '스크롤 뒤 알림')
    shorts.open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'boom'}))
    tile = page.get_by_role('radiogroup', name='배치').get_by_role('radio', name='정사각')
    tile.scroll_into_view_if_needed()
    tile.click()
    check_toast_in_view(page)


def editor_toast_scrolled(env, page, ctx):
    target = editor.project(env, ctx, '스크롤 뒤 알림', cuts=1)
    page.set_default_timeout(10000)
    editor.open_editor(env, page, target)
    editor.select_cut(page)
    page.route('**/api/projects/*/batch', json_route(500, {'error': 'boom'}))
    page.evaluate('() => window.scrollTo(0, document.documentElement.scrollHeight)')
    page.keyboard.press('Period')
    check_toast_in_view(page)


def editor_agent_scrolled(env, page, ctx):
    target = editor.project(env, ctx, '스크롤 뒤 에이전트 알림', cuts=1)
    page.set_default_timeout(10000)
    page.context.set_extra_http_headers({'authorization': 'Bearer probe-agent'})
    editor.open_editor(env, page, target, env.google.url)
    page.evaluate('() => window.scrollTo(0, document.documentElement.scrollHeight)')
    version = env.google.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    scene = env.library()['scenes'][2]['id']
    env.google.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'scrolled-{target["id"]}', 'ops': [
        {'op': 'cut.add_from_scene', 'args': {'id': 'c_agent', 'scene_id': scene, 'slot': {'from_marker': 8, 'to_marker': 12}}}]}, headers={'x-tempest-actor': 'agent:blossom'})
    page.get_by_text(re.compile('blossom 님이 컷 1개를 바꿨어요')).wait_for()
    check(page.evaluate('scrollY') > 0, '아래로 스크롤하지 않은 채 에이전트 알림을 받았습니다(시험 전제 깨짐)')
    undo = page.locator('.toast').get_by_role('button', name='되돌리기')
    check_on_top(page, undo, '에이전트 알림의 되돌리기 단추')
    undo.click()
    has_agent_cut = lambda: any(c['id'] == 'c_agent' for c in env.google.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['cuts'])
    shorts.wait_server(has_agent_cut, False, '에이전트 알림에서 되돌리기')


PHONE_JS = '''() => {
  const r = (q) => document.querySelector(q).getBoundingClientRect();
  const position = getComputedStyle(document.querySelector('.ed-bar')).position;
  const pinned = position === 'sticky' || position === 'fixed';
  const cover = Math.max(r('.ptop').bottom, pinned ? r('.ed-bar').bottom : 0);
  return { pinned, bar: Math.round(r('.ed-bar').height), cover: Math.round(cover), frame: [Math.round(r('.vstage').top), Math.round(r('.vstage').bottom)],
           play: [Math.round(r('.mon .transport').top), Math.round(r('.mon .transport').bottom)], height: innerHeight };
}'''
ONE_ROW = 48


def shorts_phone(env, page, ctx):
    page.set_viewport_size({'width': ctx['width'], 'height': 740})
    target = Shorts(env).project(ctx, '폰 높이')
    shorts.open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    page.locator('.mon').evaluate('el => el.scrollIntoView({ block: "start" })')
    g = page.evaluate(PHONE_JS)
    check(not g['pinned'] or g['bar'] <= ONE_ROW, f'머리 줄 말고 화면에 붙은 편집 바가 {g["bar"]}px로 컨트롤 한 줄을 넘습니다')
    check(g['cover'] <= g['frame'][0] and g['frame'][1] <= g['height'], f'360x740에서 미리보기 9:16 프레임이 뷰포트에 다 들지 않습니다({g})')
    check(g['cover'] <= g['play'][0] and g['play'][1] <= g['height'], f'360x740에서 재생 단추가 뷰포트 밖입니다({g})')
    page.evaluate('() => window.scrollTo(0, 0)')


def shorts_height(env, page, ctx, height):
    width = ctx['width']
    page.set_viewport_size({'width': width, 'height': height})
    target = Shorts(env).project(ctx, '낮은 창 미리보기')
    shorts.open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    stage = page.locator('.vstage').bounding_box()
    wait_cues(page, 't_title', 't_cap')
    bands = shown(page)
    check(len(bands) == 2, f'{width}x{height}: 제목과 자막 두 덩어리가 아닙니다({bands})')
    title = {'y': stage['y'] + bands[0]['top'] * stage['height'], 'height': (bands[0]['bottom'] - bands[0]['top']) * stage['height']}
    caption = {'y': stage['y'] + bands[1]['top'] * stage['height'], 'height': (bands[1]['bottom'] - bands[1]['top']) * stage['height']}
    size = (round(stage['width']), round(stage['height']))
    check(size == (252, 448) if height == 1000 else size[0] >= 252 and size[1] >= 448,
          f'{width}x{height}: 숏츠 프레임 {size[0]}x{size[1]}, 기준 252x448')
    check(abs(stage['width'] / stage['height'] - 9 / 16) < 0.001, f'{width}x{height}: 프레임이 9:16이 아닙니다')
    check(title['y'] + title['height'] <= caption['y'], f'{width}x{height}: 제목과 자막이 겹칩니다')
    if height < 1000:
        scroll_y, timeline_bottom = page.locator('.short-tl').evaluate('''el => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          return [scrollY, el.getBoundingClientRect().bottom];
        }''')
        check(scroll_y > 0 and timeline_bottom <= height, f'{width}x{height}: 스크롤로 타임라인 끝에 닿지 않습니다')
    if height == 800:
        page.route('**/api/projects/*/batch', json_route(500, {'error': 'boom'}))
        page.get_by_role('radiogroup', name='배치').get_by_role('radio', name='정사각').click()
        check_toast_in_view(page)
    page.evaluate('() => window.scrollTo(0, 0)')
    if height == 800:
        page.screenshot(path=str(ctx['out'] / 'shorts-viewport-1440x800.png'))
    print(f'{width}x{height}: 숏츠 프레임 {size[0]}x{size[1]}, 제목 끝 {title["y"] + title["height"]:.0f}, 자막 시작 {caption["y"]:.0f}')


HEIGHT = {360: 740, 768: 1024, 834: 1194, 1024: 768}
BLOSSOM = {'authorization': 'Bearer probe-agent', 'x-tempest-actor': 'agent:blossom'}
HIDDEN_POINTS_JS = '''([el, shape]) => {
  const b = el.getBoundingClientRect();
  const mid = b.top + b.height / 2;
  const points = shape === 'corners' ? [[b.left + 24, b.top + 4], [b.right - 24, b.top + 4]] : [[b.left + 2, mid], [b.left + b.width / 2, mid], [b.right - 2, mid]];
  if (shape === 'five') points.push([b.left + b.width / 2, b.top + 2], [b.left + b.width / 2, b.bottom - 2]);
  return points.filter(([x, y]) => !el.contains(document.elementFromPoint(x, y))).length;
}'''
BAR_PARTS = '.ed-title, .kind-badge, .saved, button, a.btn'


def phone_size(page, ctx):
    page.set_viewport_size({'width': ctx['width'], 'height': HEIGHT[ctx['width']]})


def check_bar_clear(page, what):
    page.evaluate('() => window.scrollTo(0, 0)')
    page.wait_for_timeout(100)
    bar = page.locator('.ed-bar').first
    toast = page.locator('.toast').bounding_box()
    bottom = bar.bounding_box()
    check(toast['y'] >= bottom['y'] + bottom['height'] - 0.5, f'{what} 알림(top {toast["y"]:.0f})이 편집 바(bottom {bottom["y"] + bottom["height"]:.0f})를 덮습니다')
    for part in bar.locator(BAR_PARTS).all():
        if not part.is_visible():
            continue
        hidden = page.evaluate(HIDDEN_POINTS_JS, [part.element_handle(), 'five'])
        name = part.get_attribute('aria-label') or part.inner_text().strip()
        check(hidden == 0, f'{what} 알림이 뜬 채 편집 바의 {name!r}이 다섯 점 중 {hidden}점에서 가려집니다')


def agent_slip(env, target, cut, frames):
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'slip-{target["id"]}-{version}', 'ops': [
        {'op': 'cut.slip', 'target_id': cut['id'], 'expected_rev': cut['rev'], 'args': {'delta_t': {'num': frames * 1001, 'den': 60000}}}]}, headers=BLOSSOM)


def editor_agent_cover(env, page, ctx):
    phone_size(page, ctx)
    target = editor.project(env, ctx, '바 위 에이전트 알림', cuts=1)
    page.set_default_timeout(10000)
    editor.open_editor(env, page, target)
    agent_slip(env, target, editor.doc(env, target)['cuts'][0], 3)
    page.get_by_text(re.compile('blossom 님이')).wait_for()
    check_bar_clear(page, 'S4 에이전트')


def shorts_conflict_cover(env, page, ctx):
    phone_size(page, ctx)
    target = Shorts(env).project(ctx, '바 위 충돌 알림')
    shorts.open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    page.route('**/api/projects/*/batch', json_route(409, shorts.CONFLICT))
    shorts.radio(page, '배치', '정사각')
    page.locator('.toast').wait_for()
    check_bar_clear(page, '숏츠 충돌')


def editor_cross(env, page, ctx, scrolled):
    phone_size(page, ctx)
    target = editor.project(env, ctx, '알림에서 되돌리기 확인', cuts=1)
    page.set_default_timeout(10000)
    editor.open_editor(env, page, target)
    agent_slip(env, target, editor.doc(env, target)['cuts'][0], 3)
    page.get_by_text(re.compile('blossom 님이')).wait_for()
    editor.select_cut(page)
    page.wait_for_function('() => document.querySelector(".insp dd.row .step-v").textContent === "+3f"')
    page.keyboard.press('Period')
    page.wait_for_function('() => document.querySelector(".insp dd.row .step-v").textContent === "+4f"')
    page.evaluate('() => window.scrollTo(0, document.documentElement.scrollHeight)' if scrolled else '() => window.scrollTo(0, 0)')
    page.locator('.toast').get_by_role('button', name='되돌리기').click()
    confirm = page.get_by_role('alertdialog', name='되돌리기 확인')
    confirm.wait_for()
    parts = (('문장', confirm.locator('p').first, 'three'), ('취소', confirm.get_by_role('button', name='취소'), 'three'),
             ('그래도 되돌리기', confirm.get_by_role('button', name='그래도 되돌리기'), 'three'), ('위 모서리', confirm, 'corners'))
    for name, part, shape in parts:
        hidden = page.evaluate(HIDDEN_POINTS_JS, [part.element_handle(), shape])
        check(hidden == 0, f'알림에서 연 되돌리기 확인 창({name})이 {hidden}점에서 가려집니다')


TABS = (('편집', '/edit'), ('Premiere에서 가져오기', '/import'), ('완성본', '/final'))
SCREEN = {'/edit': None, '/import': 'main.imp', '/final': 'main.final'}


CRUMB_JS = '''() => {
  const el = document.querySelector('.ptop .path-part:last-child .crumb');
  if (!el || !el.getClientRects().length) return null;
  const style = getComputedStyle(el);
  return { clipped: el.scrollWidth > el.clientWidth + 1, display: style.display, overflow: style.textOverflow,
           right: el.getBoundingClientRect().right, tabs: document.querySelector('.ptop .ed-tabs').getBoundingClientRect().left };
}'''


def check_tabs(page, here, what):
    navs = page.get_by_role('navigation', name='편집기')
    check(navs.count() == 1, f'{what}: 탭 줄이 {navs.count()}개입니다')
    check(page.locator('nav').filter(has_text='완성본').count() == 1, f'{what}: 완성본 탭이 두 탭 줄에 나뉘어 있습니다')
    check(navs.first.evaluate('el => !!el.closest(".ptop")'), f'{what}: 탭 줄이 머리 줄에 없습니다')
    links = navs.get_by_role('link')
    labels = [link.get_attribute('aria-label') or link.inner_text().strip() for link in links.all()]
    check(labels == [label for label, _ in TABS], f'{what}: 탭 순서가 {labels}입니다')
    for link, (label, _) in zip(links.all(), TABS):
        current = link.get_attribute('aria-current')
        check((current == 'page') == (label == here), f'{what}: {label} 탭의 aria-current가 {current!r}입니다')
        hidden = page.evaluate(HIDDEN_POINTS_JS, [link.element_handle(), 'five'])
        check(hidden == 0, f'{what}: {label} 탭이 다섯 점 중 {hidden}점에서 가려지거나 화면 밖입니다')
        check(link.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), f'{what}: {label} 탭 글자가 잘립니다')
    check(page.locator('.ptop').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), f'{what}: 머리 줄이 가로로 넘칩니다')
    name = page.evaluate(CRUMB_JS)
    if name:
        check(not name['clipped'] or (name['display'] not in ('flex', 'inline-flex', 'grid', 'inline-grid') and name['overflow'] == 'ellipsis'),
              f'{what}: 머리 줄 프로젝트 이름이 말줄임 없이 잘립니다(display {name["display"]}, text-overflow {name["overflow"]})')
        check(name['right'] <= name['tabs'] + 0.5, f'{what}: 머리 줄 프로젝트 이름 끝({name["right"]:.0f})이 탭 줄 왼쪽({name["tabs"]:.0f})을 넘습니다')


def tab_walk(env, page, ctx, kind):
    page.set_default_timeout(10000)
    if kind == 's4':
        target = editor.project(env, ctx, LONG_TITLE, cuts=1)
        editor.open_editor(env, page, target)
        edit_screen = '.tl-canvas'
    else:
        target = Shorts(env).project(ctx, LONG_TITLE)
        shorts.open_shorts(env, page, target)
        edit_screen = '.ed.short .vstage'
    what = f'{kind} 탭'
    check_tabs(page, '편집', f'{what} 편집')
    for label, suffix in (('Premiere에서 가져오기', '/import'), ('완성본', '/final'), ('편집', '/edit'), ('완성본', '/final'), ('Premiere에서 가져오기', '/import'), ('편집', '/edit')):
        page.get_by_role('navigation', name='편집기').get_by_role('link', name=label).click()
        page.wait_for_url(f'**/p/{target["id"]}{suffix}')
        page.locator(SCREEN[suffix] or edit_screen).first.wait_for()
        check_tabs(page, label, f'{what} {label}')


HEADER_JS = '''() => { const head = document.querySelector('.ptop'); const shown = (el) => !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0;
  const boxes = [...head.children].filter((el) => !el.classList.contains('sp') && shown(el)).map((el) => el.getBoundingClientRect());
  const middles = boxes.map((b) => b.top + b.height / 2);
  const crumb = head.querySelector('.path-part:last-child .crumb');
  let name = null;
  if (shown(crumb)) {
    const range = document.createRange(); range.setStart(crumb.firstChild, 0); range.setEnd(crumb.firstChild, 2);
    const style = getComputedStyle(crumb); const pen = document.createElement('canvas').getContext('2d'); pen.font = style.font;
    name = { room: crumb.clientWidth, need: range.getBoundingClientRect().width + pen.measureText('…').width, ellipsis: style.display === 'block' && style.textOverflow === 'ellipsis' };
  }
  return { edge: innerWidth - head.querySelector('.who-me .av').getBoundingClientRect().right, path: shown(head.querySelector('.path')), sep: shown(head.querySelector(':scope > .vsep')), name,
           oneRow: Math.max(...middles) - Math.min(...middles) <= 1, overlap: boxes.some((b, i) => i > 0 && b.left < boxes[i - 1].right - 0.5), overflow: head.scrollWidth - head.clientWidth }; }'''


def check_header(page, width):
    page.set_viewport_size({'width': width, 'height': 900})
    page.wait_for_timeout(200)
    head = page.evaluate(HEADER_JS)
    check(abs(head['edge'] - 32) <= 1, f'{width}: 아바타 오른쪽 끝 여백이 {head["edge"]:.0f}입니다(32)')
    check(head['path'] == head['sep'], f'{width}: 경로 보임 {head["path"]}, 구분선 보임 {head["sep"]}')
    name = head['name']
    check(not head['path'] or (name and name['ellipsis'] and name['room'] >= name['need']), f'{width}: 경로에 두 글자와 말줄임 자리가 없습니다({name})')
    check(head['oneRow'] and not head['overlap'] and head['overflow'] <= 1, f'{width}: 머리 줄이 한 줄이 아니거나 겹치거나 넘칩니다({head})')


def header_edge(env, page, ctx):
    target = Shorts(env).project(ctx, LONG_TITLE)
    shorts.open_shorts(env, page, target)
    page.get_by_role('button', name=project_settings.OPEN).wait_for()
    for width in (1024, 834, 801, 800, 768, 721):
        check_header(page, width)
    made = env.dev.call('POST', '/api/invites', {'name': '머리 줄 시험', 'project_ids': [target['id']], 'expires_days': 7})
    context, window = worker_window(env, page, made['url'])
    try:
        window.goto(f'{env.google.url}/p/{target["id"]}/edit')
        window.get_by_role('navigation', name='편집기').wait_for()
        for width in (834, 768, 721):
            window.set_viewport_size({'width': width, 'height': 900})
            window.wait_for_timeout(200)
            check(window.locator('.ptop .path').is_visible() and window.locator('.ptop > .vsep').is_visible(), f'{width}: 작업자 머리 줄에서 경로나 구분선이 사라졌습니다')
    finally:
        context.close()


def scenario(probe):
    allow_tile_overlays(probe)
    server = ServerProcess()
    google = ServerProcess('google', server)
    probe.servers.extend([google, server])
    env = library.Env(server, google, Seed(server, google), probe.servers)
    probe.context_options(locale='ko-KR', reduced_motion='reduce')

    def with_env(fn):
        def run(page, ctx):
            fn(env, page, ctx)
            page.evaluate('() => window.scrollTo(0, 0)')
        return run

    for module in (shorts, final):
        for name, fn, tags in module.STATES:
            probe.state(name, with_env(fn), widths=WIDTHS, themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    for name, fn, tags in final.SETTINGS_STATES:
        probe.state(name, with_env(fn), widths=WIDTHS, themes=['light', 'dark'], allow=tuple(item for tag in tags for item in ALLOW[tag]))
    for name, fn, widths, tags in project_settings.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    for name, fn, widths, allow in optimistic.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=allow)
    probe.state('shorts-resize', with_env(shorts.resize), widths=[1440], themes=THEMES)
    for name, fn, widths, tags in captions.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    probe.state('header-edge', with_env(header_edge), widths=[1024], themes=THEMES)
    for name, fn, widths, allow in keys.SHORTS_STATES + caption_reveal.SHORTS_STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=allow)
    for name, fn, widths, _, tags in insert.STATES + drawer.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    for name, fn, widths, tags in bin_probe.STATES + bin_review.STATES + file_insert.STATES:
        probe.state(name, with_env(fn), widths=widths, themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]) + OUT_OF_TARGET.get(name, ()))
    scrolled_failure = ALLOW['failed'] + ALLOW['toast']
    probe.state('shorts-toast-scrolled', lambda page, ctx: shorts_toast_scrolled(env, page, ctx), widths=[360], themes=THEMES, allow=scrolled_failure)
    probe.state('editor-toast-scrolled', lambda page, ctx: editor_toast_scrolled(env, page, ctx), widths=[360], themes=THEMES, allow=scrolled_failure)
    probe.state('editor-agent-scrolled', lambda page, ctx: editor_agent_scrolled(env, page, ctx), widths=[360], themes=THEMES, allow=ALLOW['toast'])
    for name, fn, allow in (('editor-agent-cover', editor_agent_cover, ALLOW['toast']), ('shorts-conflict-cover', shorts_conflict_cover, ALLOW['conflict'] + ALLOW['toast'])):
        probe.state(name, (lambda fn: lambda page, ctx: fn(env, page, ctx))(fn), widths=list(HEIGHT), themes=THEMES, allow=allow)
    for label, scrolled in (('top', False), ('bottom', True)):
        probe.state(f'editor-cross-{label}', (lambda scrolled: lambda page, ctx: editor_cross(env, page, ctx, scrolled))(scrolled), widths=[360, 1024], themes=THEMES, allow=ALLOW['dialog'] + ALLOW['toast'])
    probe.state('shorts-phone-740', lambda page, ctx: shorts_phone(env, page, ctx), widths=[360], themes=THEMES)
    for width, height in ((1440, 800), (1440, 900), (1280, 720), (1440, 1000)):
        probe.state(f'shorts-height-{height}', lambda page, ctx, height=height: shorts_height(env, page, ctx, height),
                    widths=[width], themes=THEMES, allow=(FAILED_CONSOLE,) if height == 800 else ())
    for kind in ('s4', 'shorts'):
        probe.state(f'tabs-{kind}', (lambda kind: lambda page, ctx: tab_walk(env, page, ctx, kind))(kind), widths=[1440, 1024, 834, 768, 721, 360], themes=THEMES)
