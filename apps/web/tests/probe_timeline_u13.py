import io
import math
import time
from urllib.parse import parse_qs, urlsplit

from PIL import Image, ImageChops

from probe_drag import build, cut_of, hold, release, shot, wait_for_cut
from probe_editor import doc, open_editor
from probe_media import short_proxy
from probe_support import check, distinct, pixel

FAILED_MEDIA = ({'rule': 'console-error', 'selector': 'console', 'why': '미리보기 실패 안내를 보이려고 영상 주소에 일부러 만든 403'},)
NARROW_CLIP = ({'rule': 'contrast', 'selector': '.clip-body > span', 'why': '대상 밖 기존 결함: 글자 자리보다 좁은 컷의 잘린 글자'},)
BACK, FORTH = '1프레임 앞으로 슬립', '1프레임 뒤로 슬립'
CAP_PAUSED_JS = '''(() => {
  const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'readyState');
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { ...own, get() {
    const state = own.get.call(this);
    return this instanceof HTMLVideoElement && this.paused ? Math.min(state, 2) : state;
  } });
})()'''
SETTLED_JS = '''() => { const v = document.querySelector('.pv-video.on');
  return Boolean(v && !v.seeking && v.readyState >= 2 && !document.querySelector('.pv-loading')); }'''
CHURN_JS = '''() => new Promise((done) => {
  const videos = [...document.querySelectorAll('.pv-video')];
  const shown = new Set();
  let seeks = 0;
  const count = () => { seeks += 1; };
  videos.forEach((v) => v.addEventListener('seeking', count));
  let left = 60;
  const tick = () => {
    shown.add(videos.findIndex((v) => v.classList.contains('on')));
    if (--left) requestAnimationFrame(tick);
    else { videos.forEach((v) => v.removeEventListener('seeking', count)); done({ shown: shown.size, seeks }); }
  };
  requestAnimationFrame(tick);
})'''
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
FOCUS_JS = '() => document.activeElement.getAttribute("aria-label") ?? document.activeElement.tagName'
GRID_JS = '''() => {
  const grid = document.querySelector('.tl-beat-grid');
  const box = (el) => el.getBoundingClientRect();
  const lines = [...grid.querySelectorAll('.tl-beat')].map((el) => ({ major: el.classList.contains('major'), x: parseFloat(el.style.left),
    left: box(el).left, style: getComputedStyle(el).borderLeftStyle, color: getComputedStyle(el).borderLeftColor, height: box(el).height }));
  const ticks = [...document.querySelectorAll('.tl-ruler .tick')].map((el) => ({ major: el.classList.contains('major'), x: parseFloat(el.style.left),
    height: box(el).height, width: box(el).width, color: getComputedStyle(el).backgroundColor }));
  return { lines, ticks, top: box(grid).top, bottom: box(grid).bottom, rulerBottom: box(document.querySelector('.tl-ruler')).bottom,
    canvasBottom: box(document.querySelector('.tl-canvas')).bottom, events: getComputedStyle(grid).pointerEvents,
    hidden: grid.getAttribute('aria-hidden'), focusable: grid.querySelectorAll('button, a, input, [tabindex]').length };
}'''
CAPTIONS = [('t_long', 0, 400, '첫 번째 자막은 여러 박자선을 지나도록 길게 적어 둔 시험 문장입니다'), ('t_short', 420, 700, '두 번째 자막')]
COVERS_JS = '''() => {
  const rect = (el) => el.getBoundingClientRect();
  const tl = rect(document.querySelector('.tl'));
  const out = [];
  const add = (what, left, top, right, bottom) => out.push({ what, left: Math.max(left, tl.left), top: Math.max(top, tl.top),
    right: Math.min(right, tl.right), bottom: Math.min(bottom, tl.bottom) });
  const whole = (what, el) => { const r = rect(el); add(what, r.left, r.top, r.right, r.bottom); };
  document.querySelectorAll('.tl-lane .clip').forEach((clip) => {
    const c = rect(clip);
    const kind = ['cue', 'aud'].find((name) => clip.classList.contains(name)) ?? 'cut';
    add(`${kind} 상자`, c.left + 13, c.top, c.right - 13, c.bottom);
    clip.querySelectorAll('.clip-t, .clip-d, :scope > .ell').forEach((el) => {
      const r = rect(el);
      add(`${kind} 이름표`, Math.max(r.left, c.left + 2), r.top, Math.min(r.right, c.right - 2), r.bottom);
    });
    if (!clip.classList.contains('on')) return;
    add(`${kind} 고른 테두리`, c.left, c.top + 13, c.left + 2, c.bottom - 13);
    add(`${kind} 고른 테두리`, c.right - 2, c.top + 13, c.right, c.bottom - 13);
  });
  whole('트랙 머리', document.querySelector('.tl-heads'));
  whole('눈금자', document.querySelector('.tl-ruler'));
  whole('재생 위치선', document.querySelector('.tl-playhead'));
  return out;
}'''


def short_project(env, ctx, name):
    target = env.dev.project(f'{name} {ctx["width"]} {time.time_ns() % 100000}', 'longform', '타임라인 시험')
    short = env.seed.media(target, 'short_source_take.mp4', 'no-scenes', proxy=short_proxy(env.dev.temp, 2))
    after = env.seed.media(target, 'next_take.mp4', 'no-scenes')
    ops = [{'op': 'cut.add', 'args': {'id': 'c_short', 'media': short['id'], 'src_in_t': {'num': 1, 'den': 1}, 'src_out_t': {'num': 3, 'den': 1}, 'seq_in': 0}},
           {'op': 'cut.add', 'args': {'id': 'c_next', 'media': after['id'], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 2, 'den': 1}, 'seq_in': 120}}]
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'u13-{time.time_ns()}', 'ops': ops})
    return target, short


def pick(page, cut_id):
    page.locator(f'[data-cut="{cut_id}"] .clip-body').click()
    page.get_by_role('complementary', name='고른 컷').wait_for()


def wait_step(page, value):
    page.wait_for_function('(value) => document.querySelector(".insp dd.row .step-v").textContent === value', arg=value, timeout=5000)


def settled(page, what):
    try:
        page.wait_for_function(SETTLED_JS, timeout=5000)
        for _ in range(6):
            page.wait_for_timeout(200)
            check(page.evaluate(SETTLED_JS), f'{what}: 미리보기가 다시 불러오는 중으로 돌아갑니다')
    except Exception as error:
        raise AssertionError(f'{what}: 미리보기가 불러오는 중에서 멈춥니다 ({str(error).splitlines()[0]})')


def play_past(page, frame, what):
    page.get_by_role('button', name='재생').click()
    try:
        page.wait_for_function('(frame) => +document.querySelector(".pv-stage").dataset.frame > frame', arg=frame, timeout=10000)
    except Exception:
        raise AssertionError(f'{what}: 재생이 {page.locator(".pv-stage").get_attribute("data-frame")}프레임에서 멈춥니다')
    if page.get_by_role('button', name='멈춤').count():
        page.get_by_role('button', name='멈춤').click()


def slip_label(env, page, ctx):
    target, _ = short_project(env, ctx, '씬 없는 컷 슬립')
    open_editor(env, page, target)
    pick(page, 'c_short')
    step = page.locator('.insp dd.row .step-v')
    check(step.inner_text() == '60f', f'씬 없는 컷의 슬립 칸이 원본 시작 프레임이 아닙니다: {step.inner_text()}')
    page.get_by_role('button', name=FORTH).click()
    wait_step(page, '61f')
    check(page.evaluate(FOCUS_JS) == FORTH, f'14: 슬립 단추를 누른 뒤 초점이 단추에 없습니다: {page.evaluate(FOCUS_JS)}')
    page.get_by_role('button', name=BACK).click()
    wait_step(page, '60f')
    page.keyboard.press('Period')
    wait_step(page, '61f')
    page.keyboard.press('Comma')
    wait_step(page, '60f')
    page.get_by_role('button', name=BACK).focus()
    page.keyboard.press('Tab')
    check(page.evaluate(FOCUS_JS) == FORTH, f'15: 슬립 앞 단추 다음 Tab이 뒤 단추가 아닙니다: {page.evaluate(FOCUS_JS)}')
    check(page.evaluate(NO_OVERFLOW_JS), f'16: {ctx["width"]}에서 가로 넘침이 있습니다')
    step.scroll_into_view_if_needed()
    shot(page, ctx, 'inspector')


def slip_preview(env, page, ctx):
    target, _ = short_project(env, ctx, '원본 끝 넘는 슬립')
    open_editor(env, page, target)
    pick(page, 'c_short')
    settled(page, '슬립 전')
    for _ in range(7):
        page.keyboard.press('Shift+Period')
    wait_for_cut(env, page, target, 'c_short', lambda c: c['src_in_t']['num'] / c['src_in_t']['den'] > 2.1, '프록시 끝을 넘기는 슬립')
    settled(page, '프록시 끝을 넘긴 슬립 뒤')
    churn = page.evaluate(CHURN_JS)
    check(churn == {'shown': 1, 'seeks': 0}, f'정지한 원본 끝에서 미리보기가 영상을 갈아 끼우며 다시 탐색합니다: {churn}')
    at = page.locator('.pv-video.on').evaluate('(v) => v.currentTime')
    check(at >= 1.9, f'끝을 넘긴 슬립에서 마지막 화면이 아닙니다: {at}')
    shot(page, ctx, 'past-end')
    play_past(page, 150, '원본 끝을 넘는 컷에서 다음 컷으로')


def buffer_play(env, page, ctx):
    page.add_init_script(CAP_PAUSED_JS)
    target, _ = short_project(env, ctx, '멈춘 영상은 현재 화면만')
    open_editor(env, page, target)
    settled(page, '재생 전')
    play_past(page, 150, '멈춘 영상의 버퍼가 현재 화면뿐일 때')


def preview_error(env, page, ctx):
    target, media = short_project(env, ctx, '미리보기 실패')
    url = env.dev.call('GET', f'/api/media/{media["id"]}')['views']['proxy_url']
    key = parse_qs(urlsplit(url).query)['key'][0]

    def refuse(route):
        if parse_qs(urlsplit(route.request.url).query).get('key', [None])[0] == key:
            route.fulfill(status=403, body='expired')
        else:
            route.continue_()

    pattern = f'**{urlsplit(url).path}**'
    page.route(pattern, refuse)
    open_editor(env, page, target)
    page.get_by_text('이 컷을 불러오지 못했어요').wait_for(timeout=15000)
    check(page.evaluate(NO_OVERFLOW_JS), f'17: {ctx["width"]}에서 실패 안내가 가로로 넘칩니다')
    page.get_by_role('button', name='다시 시도').scroll_into_view_if_needed()
    shot(page, ctx, 'failed')
    page.unroute(pattern, refuse)
    page.get_by_role('button', name='다시 시도').click()
    page.get_by_text('이 컷을 불러오지 못했어요').wait_for(state='detached')
    settled(page, '다시 시도 뒤')


def x_of(page, cut, frame):
    ppf = page.locator(f'[data-cut="{cut["id"]}"]').bounding_box()['width'] / (cut['seq_out'] - cut['seq_in'])
    return page.locator('.tl-canvas').bounding_box()['x'] + frame * ppf


def grab_edge(page, cut_id, edge, x):
    box = page.locator(f'[data-cut="{cut_id}"] .edge.{edge}').bounding_box()
    start = (box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    hold(page, start, (x, start[1]))


def check_line(page, x, what):
    line = page.locator('.tl-snap-line')
    check(line.count() == 1, f'{what}: 스냅 세로선이 없습니다')
    check(abs(line.bounding_box()['x'] - x) <= 1.5, f'{what}: 스냅 세로선이 붙은 자리에 없습니다: {line.bounding_box()["x"]} / {x}')


def trimmed(env, page, target, before, key, what):
    after = wait_for_cut(env, page, target, before['id'], lambda c: c[key] != before[key], what)
    page.locator(f'[data-cut="{after["id"]}"] .clip-body[data-start="{after["seq_in"]}"]').wait_for()
    page.wait_for_timeout(200)
    return after


def trim_snap(env, page, ctx):
    target = build(env, ctx, '끝 다듬기 스냅', False, [('c_a', 1, 1, 60), ('c_b', 0, 2, 400)])
    open_editor(env, page, target)
    a, b = cut_of(env, target, 'c_a'), cut_of(env, target, 'c_b')
    page.locator('[data-cut="c_a"] .clip-body').click()
    x = x_of(page, a, b['seq_in'])
    grab_edge(page, 'c_a', 'out', x - 3)
    check_line(page, x, '끝 손잡이를 다른 컷 시작 근처로')
    shot(page, ctx, 'out')
    release(page)
    page.wait_for_function('() => !document.querySelector(".tl-snap-line")')
    longer = trimmed(env, page, target, a, 'seq_out', '끝 손잡이 스냅')
    check(longer['seq_out'] == b['seq_in'] and longer['seq_in'] == a['seq_in'], f'끝이 다른 컷 시작에 붙지 않았습니다: {longer} / {b}')
    focus = page.evaluate('() => document.activeElement === document.body')
    check(not focus, '14: 끝을 다듬은 뒤 초점이 페이지 맨 앞으로 갑니다')
    ruler = page.locator('.tl-ruler').bounding_box()
    page.mouse.click(x_of(page, longer, 130), ruler['y'] + ruler['height'] / 2)
    playhead = int(page.locator('.pv-stage').get_attribute('data-frame'))
    x = x_of(page, longer, playhead)
    grab_edge(page, 'c_a', 'in', x + 3)
    check_line(page, x, '시작 손잡이를 재생 위치 근처로')
    shot(page, ctx, 'in')
    release(page)
    shorter = trimmed(env, page, target, longer, 'seq_in', '시작 손잡이 스냅')
    check(shorter['seq_in'] == playhead and shorter['seq_out'] == longer['seq_out'], f'시작이 재생 위치에 붙지 않았습니다: {shorter} / {playhead}')
    grab_edge(page, 'c_a', 'out', x_of(page, shorter, shorter['seq_out'] - 60))
    check(page.locator('.tl-snap-line').count() == 0, '붙을 곳이 없는데 스냅 세로선이 있습니다')
    page.keyboard.press('Escape')
    release(page)
    page.wait_for_timeout(500)
    check(cut_of(env, target, 'c_a') == shorter, '15: Esc로 취소한 다듬기가 문서를 바꿨습니다')


def trim_beat(env, page, ctx):
    target = build(env, ctx, '박자 다듬기 스냅', True, [('c_a', 1, 1, (0, 4)), ('c_x', 2, 2, 300)])
    open_editor(env, page, target)
    free = cut_of(env, target, 'c_x')
    page.locator('[data-cut="c_x"] .clip-body').click()
    grid = doc(env, target)['markers']['beat_grid']
    fps = doc(env, target)['sequence']['fps']
    beat = lambda index: grid['offset_frame'] + round(index * 60 / grid['bpm'] * fps['num'] / fps['den'])
    index = next(i for i in range(64) if beat(i) >= free['seq_out'] + 20)
    x = x_of(page, free, beat(index))
    grab_edge(page, 'c_x', 'out', x - 3)
    check_line(page, x, '격자 위 자유 컷 끝을 박자 근처로')
    release(page)
    moved = trimmed(env, page, target, free, 'seq_out', '박자 끝 스냅')
    check(moved['seq_out'] == beat(index), f'자유 컷 끝이 박자에 붙지 않았습니다: {moved["seq_out"]} / {beat(index)}')
    slot = cut_of(env, target, 'c_a')
    page.locator('[data-cut="c_a"] .clip-body').click()
    x = x_of(page, slot, beat(5))
    grab_edge(page, 'c_a', 'out', x - 3)
    check_line(page, x, '박자 칸 컷 끝')
    shot(page, ctx, 'slot')
    release(page)
    wider = trimmed(env, page, target, slot, 'seq_out', '박자 칸 다듬기')
    check(wider['slot'] == {'from_marker': 0, 'to_marker': 5}, f'박자 칸 컷이 박자에 맞지 않았습니다: {wider["slot"]}')


def column(page, x, y):
    return [pixel(page, x, y + step) for step in range(0, 12, 2)]


def check_grid(page, what):
    seen = page.evaluate(GRID_JS)
    lines, ticks = seen['lines'], seen['ticks']
    check(abs(seen['top'] - seen['rulerBottom']) <= 1.5 and abs(seen['bottom'] - seen['canvasBottom']) <= 1.5, f'{what}: 박자선이 트랙 전체 높이가 아닙니다: {seen["top"]}~{seen["bottom"]}')
    check(seen['events'] == 'none' and seen['hidden'] == 'true' and not seen['focusable'], f'{what}: 박자선이 누름이나 초점을 가로챕니다: {seen}')
    majors, minors = [l for l in lines if l['major']], [l for l in lines if not l['major']]
    check(majors and minors and all(l['style'] == 'solid' for l in majors) and all(l['style'] == 'dashed' for l in minors), f'{what}: 첫 박 실선, 나머지 점선이 아닙니다')
    check(majors[0]['color'] != minors[0]['color'], f'{what}: 첫 박과 나머지 박의 색이 같습니다: {majors[0]["color"]}')
    check([l['major'] for l in lines[:5]] == [True, False, False, False, True], f'{what}: 마디 첫 박이 네 박마다가 아닙니다: {[l["major"] for l in lines[:5]]}')
    check(all(any(abs(l['x'] - t['x']) <= 0.5 for t in ticks) for l in lines), f'{what}: 박자선이 눈금과 어긋납니다')
    strong, weak = next(t for t in ticks if t['major']), next(t for t in ticks if not t['major'])
    check(strong['height'] >= weak['height'] * 2 and strong['width'] > weak['width'] and strong['color'] != weak['color'], f'{what}: 눈금자의 첫 박 눈금이 구별되지 않습니다: {strong} / {weak}')
    return seen


def beat_grid(env, page, ctx):
    target = build(env, ctx, '박자 세로선', True, [('c_a', 1, 1, (0, 4)), ('c_x', 2, 2, 300)])
    open_editor(env, page, target)
    page.locator('.tl').scroll_into_view_if_needed()
    seen = check_grid(page, f'{ctx["width"]}')
    lane = page.locator('.tl-lane[data-track="V2"]').bounding_box()
    view = page.locator('.tl').bounding_box()
    clips = [page.locator(f'[data-cut="{cut}"]').bounding_box() for cut in ('c_a', 'c_x')]
    clear = [l for l in seen['lines'][1:] if l['left'] < view['x'] + view['width'] - 8 and not any(c['x'] - 4 <= l['left'] <= c['x'] + c['width'] + 4 for c in clips)]
    for major in (True, False):
        line = next(l for l in clear if l['major'] == major)
        on, off = column(page, line['left'], lane['y'] + 8), column(page, line['left'] + 4, lane['y'] + 8)
        check(any(distinct(a, b, 20) for a, b in zip(on, off)), f'{"첫 박" if major else "나머지 박"} 선이 빈 트랙 바탕과 화소로 구별되지 않습니다: {on[0]} / {off[0]}')
    check(page.evaluate(NO_OVERFLOW_JS), f'16: {ctx["width"]}에서 가로 넘침이 있습니다')
    shot(page, ctx, 'grid')


def screen(page):
    return Image.open(io.BytesIO(page.screenshot())).convert('RGB')


def check_covered(page, what, need):
    page.locator('.tl').scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    boxes = page.evaluate(COVERS_JS)
    on = screen(page)
    hidden = page.add_style_tag(content='.tl-beat-grid { visibility: hidden }')
    off = screen(page)
    hidden.evaluate('(el) => el.remove()')
    seen, changed = set(), []
    for box in boxes:
        area = (max(0, math.ceil(box['left'])), max(0, math.ceil(box['top'])), min(on.width, math.floor(box['right'])), min(on.height, math.floor(box['bottom'])))
        if area[2] <= area[0] or area[3] <= area[1]:
            continue
        seen.add(box['what'])
        if ImageChops.difference(on.crop(area), off.crop(area)).getbbox():
            changed.append(box['what'])
    check(not changed, f'{what}: 박자선이 위로 보입니다: {sorted(set(changed))}')
    check(need <= seen, f'{what}: 화소를 비교하지 못한 곳이 있습니다: {sorted(need - seen)}')


def shows(image, line, top):
    at = (math.floor(line['left']), math.ceil(line['left']))
    return any(distinct(image.getpixel((x, y)), image.getpixel((at[0] + 5, y)), 20) for x in at for y in range(math.ceil(top) + 6, math.ceil(top) + 18, 2))


def check_open_lanes(page, what):
    page.locator('.tl').evaluate('''(tl) => { const clip = tl.querySelector('.clip.aud').getBoundingClientRect();
      tl.scrollLeft = clip.right - tl.querySelector('.tl-canvas').getBoundingClientRect().left - 20; }''')
    page.locator('.tl').scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    lines = page.evaluate(GRID_JS)['lines']
    image = screen(page)
    music, end = page.locator('.tl-lane.a').bounding_box(), page.locator('.clip.aud').bounding_box()
    right = page.locator('.tl').bounding_box()
    after = [l for l in lines if end['x'] + end['width'] + 8 < l['left'] < right['x'] + right['width'] - 8]
    for major in (True, False):
        found = [l for l in after if l['major'] == major]
        check(found and shows(image, found[0], music['y']), f'{what}: 음악이 끝난 줄에 {"첫 박" if major else "나머지 박"} 선이 보이지 않습니다')
    slots = [(s, l) for s in (el.bounding_box() for el in page.locator('.slot-empty').all()) for l in after if not l['major'] and s['x'] + 14 < l['left'] < s['x'] + s['width'] - 14]
    check(slots and shows(image, slots[0][1], slots[0][0]['y']), f'{what}: 빈 박자 칸 안에 점선이 보이지 않습니다')
    page.locator('.tl').evaluate('(tl) => { tl.scrollLeft = 0; }')


def grid_under(env, page, ctx):
    target = build(env, ctx, '박자선 겹침 순서', True, [('c_a', 1, 1, (0, 4)), ('c_x', 2, 2, 300), ('c_far', 0, 2, 2600)])
    ops = [{'op': 'text.add', 'args': {'id': key, 'lang': 'KO', 'slot': 'caption', 'seq_in': start, 'seq_out': end, 'text': text}} for key, start, end, text in CAPTIONS]
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'u13-{time.time_ns()}', 'ops': ops})
    open_editor(env, page, target)
    picks = {'cut': page.locator('[data-cut="c_x"] .clip-body'), 'aud': page.locator('.tl-lane.a .clip.aud')}
    always = {'트랙 머리', '눈금자', '재생 위치선', 'cut 상자', 'cut 이름표', 'cue 이름표', 'aud 이름표'}
    for zoom in ('기본 줌', '전체 맞춤'):
        if zoom == '전체 맞춤':
            page.get_by_role('button', name=zoom).click()
        for kind, target_clip in picks.items():
            target_clip.click(position={'x': 6, 'y': 20} if kind == 'aud' else None)
            page.locator(f'.tl-lane .clip.on{".aud" if kind == "aud" else ":not(.aud)"}').wait_for()
            narrower_than_corners = {'cut 상자', 'cut 이름표'} if ctx['width'] == 360 and zoom == '전체 맞춤' else set()
            hidden_by_narrow_cut = {'cut 이름표'} if ctx['width'] == 1100 and zoom == '전체 맞춤' else set()
            selected = {f'{kind} 고른 테두리'} if kind == 'aud' or ctx['width'] > 360 else set()
            check_covered(page, f'{ctx["width"]} {zoom}', (always - narrower_than_corners - hidden_by_narrow_cut) | selected)
            shot(page, ctx, f'{"fit" if zoom == "전체 맞춤" else "base"}-{kind}')
        if zoom == '기본 줌':
            check_open_lanes(page, f'{ctx["width"]} {zoom}')


def no_grid(env, page, ctx):
    open_editor(env, page, build(env, ctx, '격자 없음', False, [('c_a', 1, 1, 60)]))
    check(page.locator('.tl-beat-grid').count() == 0, '격자가 없는 타임라인에 박자선이 있습니다')


def resize_18(env, page, ctx):
    open_editor(env, page, build(env, ctx, '박자선 창 크기', True, [('c_a', 1, 1, (0, 4))]))
    page.locator('.tl').evaluate('(el) => { el.scrollLeft = 300; }')
    page.wait_for_timeout(150)
    for width in (360, 1100, ctx['width']):
        page.set_viewport_size({'width': width, 'height': 900})
        page.wait_for_timeout(400)
        check(page.evaluate(NO_OVERFLOW_JS), f'18: {width}로 바꾸자 가로 넘침이 생깁니다')
        seen = page.evaluate(GRID_JS)
        check(seen['lines'] and abs(seen['bottom'] - seen['canvasBottom']) <= 1.5, f'18: {width}에서 박자선이 다시 서지 않습니다')
    check(abs(page.locator('.tl').evaluate('(el) => el.scrollLeft') - 300) <= 1, '18: 창 크기를 바꾸자 타임라인 스크롤이 움직입니다')


STATES = [
    ('u13-slip-label', slip_label, [1440, 360], ()),
    ('u13-slip-preview', slip_preview, [1440], ()),
    ('u13-buffer-play', buffer_play, [1440], ()),
    ('u13-preview-error-17', preview_error, [1440, 360], FAILED_MEDIA),
    ('u13-trim-snap', trim_snap, [1440], ()),
    ('u13-trim-beat', trim_beat, [1440], ()),
    ('u13-beat-grid', beat_grid, [1440, 1100, 360], NARROW_CLIP),
    ('u13-grid-under', grid_under, [1440, 1100, 360], ()),
    ('u13-no-grid', no_grid, [1440], ()),
    ('u13-resize-18', resize_18, [1440], ()),
]
