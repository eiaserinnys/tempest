import json

import probe_bin as B
import probe_shorts as shorts
from probe_support import check

HEIGHTS = {1440: 900, 1200: 800, 1100: 800, 1025: 768, 360: 740}
SCENE_ROUTE = '**/api/scenes?*'
LIBRARY_ROUTE = '**/api/projects/*/library'
JSON_HEADERS = {'content-type': 'application/json'}

COLS_JS = '''(sel) => [...document.querySelector(sel).children].filter((e) => e.getAttribute('role') !== 'separator' && getComputedStyle(e).display !== 'none')
  .map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left * 10) / 10, Math.round(r.width * 10) / 10]; })'''
MANY_JS = '''() => {
  const panel = document.querySelector('.src-panel'); const grid = panel.querySelector('.src-grid'); const put = panel.querySelector('.src-put');
  put.scrollIntoView({ block: 'center' });
  const p = panel.getBoundingClientRect(); const h = panel.querySelector('.insp-head').getBoundingClientRect(); const b = put.getBoundingClientRect(); const g = grid.getBoundingClientRect();
  const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
  return { scenes: panel.querySelectorAll('.scene-tile').length, head: h.top - p.top, put: b.top - p.top, putHit: !!hit && put.contains(hit), gridBottom: g.bottom, putTop: b.top,
    gridScrolls: grid.scrollHeight > grid.clientHeight + 1, panelScrolls: panel.scrollHeight > panel.clientHeight + 1, columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length };
}'''
INSPECTOR_JS = '''() => {
  const insp = document.querySelector('.ed-main > aside'); const box = insp.getBoundingClientRect();
  return { clip: insp.scrollWidth - insp.clientWidth, over: [...insp.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > box.right + 1).length };
}'''
BIG_JS = '''(sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return r.left + r.width / 2; }'''
RIGHT_JS = '''([sel, head]) => [document.querySelector(sel).getBoundingClientRect().right, document.querySelector(head).getBoundingClientRect().right]'''
BADGES_JS = '''() => [...document.querySelectorAll('.drawer .file-tile')].map((tile) => {
  const css = (el) => { const s = getComputedStyle(el); return [s.color, s.backgroundColor]; };
  const dur = tile.querySelector('.dur'); const rects = [...tile.querySelectorAll('.badge')].map((b) => [b.className, b.getBoundingClientRect()]);
  const overlap = rects.some(([, a], i) => rects.some(([, c], j) => j > i && a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom));
  const state = tile.querySelector('.state-badge');
  return { name: tile.querySelector('.tile-label').textContent, state: state ? state.textContent.trim() : null, same: state ? css(state).join() === css(dur).join() : null,
    used: !!tile.querySelector('.used-badge'), overlap };
})'''
CURRENT_JS = '''() => {
  const tiles = [...document.querySelectorAll('.src-panel .scene-tile')];
  const ring = tiles.filter((t) => getComputedStyle(t.querySelector('.thumb')).borderTopColor !== 'rgba(0, 0, 0, 0)').length;
  const cur = tiles.filter((t) => t.querySelector('.thumb[aria-current]'));
  const bar = cur.map((t) => { const s = getComputedStyle(t.querySelector('.thumb'), '::after'); return [s.content !== 'none' && s.content !== 'normal', s.backgroundColor, t.classList.contains('used')]; });
  return { ring, current: cur.length, bar };
}'''
FIT_JS = '''() => {
  const lum = (c) => { const v = c.match(/[\\d.]+/g).slice(0, 3).map((n) => { const x = Number(n) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bg = getComputedStyle(document.querySelector('.src-panel')).backgroundColor;
  const dim = [...document.querySelectorAll('.src-panel .scene-tile.dim')];
  return { dim: dim.length, fit: document.querySelectorAll('.src-panel .scene-tile:not(.dim)').length,
    ratios: dim.map((t) => ratio(getComputedStyle(t.querySelector('.tile-label')).color, bg)), opacity: dim.map((t) => getComputedStyle(t).opacity), img: dim.map((t) => getComputedStyle(t.querySelector('.thumb img')).opacity) };
}'''
FS_JS = '''() => { const b = document.querySelector('.src-mon .preview-fullscreen'); const r = b.getBoundingClientRect(); const s = b.closest('.proxy-stage, .pv-stage').getBoundingClientRect();
  let o = 1; for (let n = b; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
  return { opacity: o, size: [Math.round(r.width), Math.round(r.height)], gap: [Math.round(s.right - r.right), Math.round(s.bottom - r.bottom)] }; }'''
PV_FS_JS = '''() => { const b = document.querySelector('.pv-stage .preview-fullscreen, .vstage .preview-fullscreen'); const r = b.getBoundingClientRect(); const s = b.closest('.pv-stage').getBoundingClientRect();
  return { size: [Math.round(r.width), Math.round(r.height)], gap: [Math.round(s.right - r.right), Math.round(s.bottom - r.bottom)] }; }'''


def view(page, width):
    page.set_viewport_size({'width': width, 'height': HEIGHTS[width]})
    page.set_default_timeout(15000)


def open_ed(env, page, target, width):
    view(page, width)
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.tl-canvas').wait_for()
    B.tiles(page).nth(2).wait_for()


def open_sh(env, page, target, width):
    view(page, width)
    shorts.open_shorts(env, page, target)
    shorts.radio(page, '왼쪽 보기', '라이브러리')
    B.tiles(page).nth(2).wait_for()


def json_body(route, items):
    resp = route.fetch()
    route.fulfill(response=resp, body=json.dumps(items(resp.json())), headers={**resp.headers, **JSON_HEADERS})


def many_scenes(page, media):
    def add(scenes):
        base = next(s for s in scenes if s['media'] == media)
        extra = []
        for i in range(20):
            scene = dict(base)
            scene.update(id=f'syn{i:02d}', in_t={'num': i * 600, 'den': 1000}, out_t={'num': (i + 1) * 600, 'den': 1000}, label=f'짧은 씬 {i}')
            extra.append(scene)
        return [s for s in scenes if s['media'] != media] + extra
    page.route(SCENE_ROUTE, lambda route: json_body(route, add))


def many(env, page, ctx, kind):
    width = ctx['width']
    d = B.data(env)
    target = B.project(env, ctx, '씬 많음', kind=kind, cuts=2 if kind != 'longform' else 1)
    many_scenes(page, d['media'][0]['id'])
    (open_ed if kind == 'longform' else open_sh)(env, page, target, width)
    B.pick_file(page, B.NAMES[0])
    page.wait_for_timeout(600)
    top = page.evaluate(MANY_JS)
    check(top['scenes'] > 20 and top['gridScrolls'], f'씬이 많은 파일이 격자만 스크롤하지 않습니다: {top}')
    check(not top['panelScrolls'], f'소스 칸 전체가 스크롤됩니다: {top}')
    check(top['putHit'], f'「넣기」 가운데가 「넣기」가 아닙니다: {top}')
    check(top['columns'] >= 2, f'열이 둘 미만입니다: {top}')
    page.screenshot(path=str(ctx['out'] / f'bin-many-{kind}-{width}-top.png'))
    page.locator('.src-grid').evaluate('(g) => { g.scrollTop = g.scrollHeight; }')
    page.wait_for_timeout(200)
    bottom = page.evaluate(MANY_JS)
    check(abs(bottom['head'] - top['head']) <= 0.5 and abs(bottom['put'] - top['put']) <= 0.5, f'격자를 내리자 머리나 「넣기」가 움직입니다: {top} {bottom}')
    check(bottom['putHit'] and bottom['columns'] >= 2 and bottom['gridBottom'] <= bottom['putTop'] + 0.5, f'끝까지 내리면 「넣기」가 타일을 덮거나 열이 줄어듭니다: {bottom}')
    page.screenshot(path=str(ctx['out'] / f'bin-many-{kind}-{width}-bottom.png'))


def layout(env, page, ctx, kind):
    width = ctx['width']
    trailer = kind == 'longform'
    target = B.project(env, ctx, '보기 오가기', kind=kind, cuts=2 if not trailer else 1)
    (open_ed if trailer else open_sh)(env, page, target, width)
    main = '.ed-main' if trailer else '.short-main'
    head = '.pv-head' if trailer else '.mon-top'
    if trailer:
        page.locator('.clip.cut .clip-body').first.click()
        page.get_by_role('complementary', name='고른 컷').wait_for()
        check(page.evaluate(INSPECTOR_JS) == {'clip': 0, 'over': 0}, f'{width}에서 컷 속성 칸이 넘칩니다: {page.evaluate(INSPECTOR_JS)}')
    page.wait_for_timeout(300)
    cols_timeline = page.evaluate(COLS_JS, main)
    play_timeline = page.evaluate(BIG_JS, '.pv .playback-buttons .big' if trailer else '.mon .transport .big')
    B.pick_file(page, B.NAMES[0])
    page.wait_for_function('() => document.querySelector(".src-mon video")?.currentTime > 0.2')
    page.wait_for_timeout(300)
    cols_source = page.evaluate(COLS_JS, main)
    check(cols_timeline == cols_source, f'{width}에서 보기를 바꾸자 칸 폭이 바뀝니다: {cols_timeline} {cols_source}')
    play_source = page.evaluate(BIG_JS, '.src-mon .playback-buttons .big')
    check(abs(play_timeline - play_source) <= 1, f'{width}에서 재생 단추 중심이 {play_timeline}에서 {play_source}로 옮겨 갑니다')
    clock, edge = page.evaluate(RIGHT_JS, ['.src-clock .meta', head])
    check(abs(clock - edge) <= 1, f'{width}에서 시각 오른쪽 끝 {clock}이 머리 오른쪽 끝 {edge}에 맞지 않습니다')
    page.screenshot(path=str(ctx['out'] / f'bin-layout-{kind}-{width}.png'))
    page.get_by_role('radiogroup', name='가운데 보기').get_by_role('radio', name='타임라인').click()
    page.wait_for_timeout(200)
    check(page.evaluate(COLS_JS, main) == cols_timeline, f'{width}에서 타임라인으로 돌아오자 칸 폭이 다릅니다')


def split_saved(env, page, ctx):
    page.add_init_script("localStorage.setItem('tempest:split:editor:right', '280')")
    target = B.project(env, ctx, '저장한 폭')
    open_ed(env, page, target, 1440)
    page.wait_for_timeout(300)
    timeline = page.evaluate(COLS_JS, '.ed-main')
    B.pick_file(page, B.NAMES[0])
    page.wait_for_timeout(300)
    source = page.evaluate(COLS_JS, '.ed-main')
    check(timeline == source and abs(source[-1][1] - 280) <= 1, f'저장한 폭 280이 두 보기에 같게 적용되지 않습니다: {timeline} {source}')


def monitor(env, page, ctx, kind):
    page.add_init_script('Element.prototype.requestFullscreen = undefined')
    trailer = kind == 'longform'
    target = B.project(env, ctx, '전체 화면', kind=kind, cuts=2 if not trailer else 1)
    (open_ed if trailer else open_sh)(env, page, target, ctx['width'])
    page.wait_for_function('() => document.querySelector(".pv-stage .preview-fullscreen, .vstage .preview-fullscreen")')
    reference = page.evaluate(PV_FS_JS)
    B.pick_file(page, B.NAMES[0])
    page.wait_for_function('() => document.querySelector(".src-mon video")?.currentTime > 0.2')
    page.mouse.move(2, 2)
    page.wait_for_timeout(300)
    idle = page.evaluate(FS_JS)
    box = page.locator('.src-mon video').bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.wait_for_timeout(300)
    hover = page.evaluate(FS_JS)
    check(hover['opacity'] == 1, f'영상 위에 마우스를 올려도 「전체 화면」이 보이지 않습니다: {hover}')
    check(hover['size'] == reference['size'] and all(abs(a - b) <= 1 for a, b in zip(hover['gap'], reference['gap'])), f'크기나 자리가 타임라인 미리보기 단추와 다릅니다: {hover} {reference}')
    page.mouse.move(2, 2)
    page.wait_for_timeout(300)
    page.locator('.src-mon .playback-buttons .big').focus()
    page.keyboard.press('Shift+Tab')
    focused = page.evaluate('() => document.activeElement.classList.contains("preview-fullscreen")')
    check(focused and page.evaluate(FS_JS)['opacity'] == 1, f'Tab 초점이 가도 「전체 화면」이 보이지 않습니다(초점 {focused}, 처음 {idle})')
    button = page.locator('.src-mon .preview-fullscreen')
    button.click()
    page.wait_for_selector('.preview-fullscreen-fallback')
    page.screenshot(path=str(ctx['out'] / f'bin-fullscreen-{kind}.png'))
    page.keyboard.press('Escape')
    page.wait_for_selector('.preview-fullscreen-fallback', state='detached')
    check(button.evaluate(B.FOCUSED_JS), '전체 화면에서 나온 뒤 초점이 단추로 돌아오지 않습니다')


def file_states(env, page, ctx):
    d = B.data(env)
    target = B.project(env, ctx, '파일 상태', files=4)
    ids = [m['id'] for m in d['media'][:4]]

    def library(items):
        for item in items:
            if item['id'] == ids[0] or item['id'] == ids[2]:
                item['status'] = 'processing'
            if item['id'] == ids[1]:
                item['status'] = 'failed'
        return items
    page.route(LIBRARY_ROUTE, lambda route: json_body(route, library) if route.request.method == 'GET' else route.continue_())
    page.route(SCENE_ROUTE, lambda route: json_body(route, lambda scenes: [s for s in scenes if s['media'] not in ids[1:]]))
    open_ed(env, page, target, 1440)
    B.tiles(page).nth(3).wait_for()
    page.mouse.move(2, 2)
    page.wait_for_timeout(300)
    badges = {b['name']: b for b in page.evaluate(BADGES_JS)}
    check(badges[B.NAMES[0]]['state'] == '처리 중' and badges[B.NAMES[0]]['used'] and badges[B.NAMES[1]]['state'] == '실패', f'처리 중과 실패 배지가 없습니다: {badges}')
    check(all(b['same'] in (None, True) and not b['overlap'] for b in badges.values()), f'배지 색이 길이 배지와 다르거나 겹칩니다: {badges}')
    page.screenshot(path=str(ctx['out'] / 'bin-file-badges.png'))
    wanted = {B.NAMES[2]: '씬을 찾는 중이에요', B.NAMES[1]: '파일을 처리하지 못해 씬을 찾지 못했어요', B.NAMES[3]: '씬이 없어요'}
    for name, text in wanted.items():
        B.pick_file(page, name)
        empty = page.locator('.src-empty')
        check(empty.count() == 1 and empty.inner_text().strip() == text, f'{name}의 소스 칸 문구가 「{text}」가 아닙니다: {empty.all_inner_texts()}')
        page.screenshot(path=str(ctx['out'] / f'bin-src-empty-{wanted[name][:2]}-{B.NAMES.index(name)}.png'))


def current_and_fit(env, page, ctx):
    target = B.project(env, ctx, '재생 위치')
    open_ed(env, page, target, 1440)
    B.pick_file(page, B.NAMES[0])
    page.wait_for_function('() => document.querySelector(".src-mon video")?.currentTime > 0.2')
    page.wait_for_selector('.src-panel .thumb[aria-current]')
    page.mouse.move(2, 2)
    page.wait_for_timeout(200)
    now = page.evaluate(CURRENT_JS)
    check(now['ring'] == 1 and now['current'] == 1 and all(bar[0] for bar in now['bar']), f'테두리 타일이 하나가 아니거나 재생 위치 막대가 없습니다: {now}')
    check(any(bar[2] for bar in now['bar']), f'「씀」으로 흐려진 타일 위의 재생 위치를 확인하지 못했습니다: {now}')
    page.screenshot(path=str(ctx['out'] / 'bin-current.png'))
    page.get_by_role('radiogroup', name='가운데 보기').get_by_role('radio', name='타임라인').click()
    page.get_by_role('button', name='비트 5–9 빈 칸').click()
    page.get_by_role('menuitem', name='이 칸에 맞는 씬 찾기').click()
    page.wait_for_timeout(300)
    B.pick_file(page, B.NAMES[0])
    page.wait_for_timeout(500)
    page.mouse.move(2, 2)
    fit = page.evaluate(FIT_JS)
    check(fit['dim'] >= 1 and fit['fit'] >= 1 and all(r >= 4.5 for r in fit['ratios']) and set(fit['opacity']) == {'1'} and all(float(o) < 0.5 for o in fit['img']), f'칸에 맞춤으로 흐려진 씬 이름이 읽히지 않거나 타일 전체가 흐립니다: {fit}')
    page.screenshot(path=str(ctx['out'] / 'bin-fit.png'))


STATES = [
    ('bin-many', lambda env, page, ctx: many(env, page, ctx, 'longform'), [1440, 1100, 1025, 360], ('scrolled',)),
    ('bin-many-shorts', lambda env, page, ctx: many(env, page, ctx, 'shorts50'), [1440, 1100], ('scrolled',)),
    ('bin-layout', lambda env, page, ctx: layout(env, page, ctx, 'longform'), [1440, 1200, 1100, 1025, 360], ('inspector-edge',)),
    ('bin-layout-shorts', lambda env, page, ctx: layout(env, page, ctx, 'shorts50'), [1440, 1100, 1025, 360], ()),
    ('bin-split-saved', split_saved, [1440], ()),
    ('bin-monitor', lambda env, page, ctx: monitor(env, page, ctx, 'longform'), [1440], ()),
    ('bin-monitor-shorts', lambda env, page, ctx: monitor(env, page, ctx, 'shorts50'), [1440], ()),
    ('bin-file-states', file_states, [1440], ()),
    ('bin-current-fit', current_and_fit, [1440], ()),
]
