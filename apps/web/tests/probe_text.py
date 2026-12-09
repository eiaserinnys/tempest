import io
import time
from urllib.parse import urlsplit

import numpy as np
from PIL import Image

from probe_ink import bands, cue_ids, ink, wait_cues, wait_ink
from probe_support import ROOT, check, check_chips, check_radio_keys

FONT = ROOT / 'worker/tempest_worker/fonts/Gaegu-Bold.ttf'
W, H = 2560, 1440
FPS = 60000 / 1001
POS = [1280, 1300]
STYLE = {'font': 'Gaegu-Bold', 'size': 120, 'color': '#FFFF00', 'anchor': 'bottom', 'pos': POS,
         'outline': {'color': '#000000', 'width': 4}, 'anim_in': {'type': 'fade', 'dur': 30}}
EN = 'Unleash Your Strength'
KO = '힘을 해방하라'
LONG_EN = 'Stop the Archdemon’s Return and Face the Forgotten Terror Beneath the Crumbling World Before the Last Light Fades'

def dark_still():
    image = io.BytesIO()
    Image.new('RGB', (320, 180), (20, 24, 32)).save(image, format='PNG')
    return image.getvalue()


def project(env, key, langs, style=STYLE, still=False, extra={}):
    if not hasattr(env, 'text_projects'):
        env.text_projects = {}
    if key in env.text_projects:
        return env.text_projects[key]
    target = env.dev.project(f'글자 미리보기 {key} {time.time_ns()}', 'qhd', '글자 검증')
    font = env.seed.media(target, 'Gaegu-Bold.ttf', data=FONT.read_bytes())
    video = env.seed.media(target, '배경.png', data=dark_still()) if still else env.seed.media(target, '배경.mp4', 'no-scenes')
    ops = [{'op': 'cut.add', 'args': {'id': f'c_{key}', 'media': video['id'], 'src_in_t': {'num': 0, 'den': 1},
            'src_out_t': {'num': 4004, 'den': 1000}, 'seq_in': 0}},
           {'op': 'slot.update', 'args': {'name': 'title', 'style': style}}]
    for lang, text in langs:
        cue = f't_{key}_{lang}'
        ops.append({'op': 'text.add', 'args': {'id': cue, 'lang': lang, 'slot': 'title', 'seq_in': 60, 'seq_out': 180,
                                               'text': text or '비움', **extra}})
        if not text:
            ops.append({'op': 'text.remove', 'target_id': cue, 'expected_rev': 0})
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'text-{key}', 'ops': ops})
    env.text_projects[key] = (target, font, {lang: f't_{key}_{lang}' for lang, text in langs if text})
    return env.text_projects[key]


def check_head(page, what):
    group = page.locator('.pv-head').get_by_role('radiogroup', name='미리보기 언어')
    check(group.count() == 1, f'{what}: 언어 고르기가 미리보기 머리 줄에 없습니다')
    view, seg, code, stage = (box.bounding_box() for box in (page.locator('.pv-head').get_by_role('radiogroup', name='가운데 보기'), group, page.locator('.pv-head .tc'), page.locator('.pv-stage')))
    middle = lambda box: box['y'] + box['height'] / 2
    check(abs(middle(seg) - middle(code)) <= 2, f'{what}: 언어 고르기와 타임코드의 세로 가운데가 다릅니다: {seg}, {code}')
    stacked = seg['y'] >= view['y'] + view['height'] - 1
    check(abs(view['x'] - stage['x']) <= 2 and (stacked and abs(seg['x'] - stage['x']) <= 2 or view['x'] + view['width'] <= seg['x']), f'{what}: 가운데 보기나 언어 고르기 왼쪽 끝이 영상 칸과 다르거나 서로 겹칩니다: {view}, {seg}, {stage["x"]}')
    check(seg['x'] + seg['width'] <= code['x'] and code['x'] + code['width'] <= stage['x'] + stage['width'] + 2,
          f'{what}: 언어 고르기와 타임코드가 겹치거나 밀려났습니다: {seg}, {code}')
    check(group.get_by_role('radio').all_inner_texts() == ['KO', 'EN'], f'{what}: 언어 순서가 다릅니다')


def pick(page, lang):
    page.get_by_role('radiogroup', name='미리보기 언어').get_by_role('radio', name=lang).click()


def open_text(env, page, target):
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.pv-stage').wait_for()
    video_ready(page)


def video_ready(page):
    page.wait_for_function('''() => { const v = document.querySelector(".pv-video.on"); const s = document.querySelector(".pv-still.on");
      return s ? s.complete && s.naturalWidth > 0 : v && v.readyState >= 2 && !v.seeking; }''', timeout=15000)


def seek(page, frame):
    ruler = page.locator('.tl-ruler')
    ruler.scroll_into_view_if_needed()
    x = page.locator('.tl-canvas').bounding_box()['x'] + frame * 56 / FPS
    box = ruler.bounding_box()
    page.mouse.click(x, box['y'] + box['height'] / 2)
    page.wait_for_function('f => Math.abs(+document.querySelector(".pv-stage").dataset.frame - f) <= 1', arg=frame, timeout=5000)
    video_ready(page)
    page.locator('.pv-stage').scroll_into_view_if_needed()
    page.wait_for_timeout(150)
    return int(page.locator('.pv-stage').get_attribute('data-frame'))


def measure(page, cue):
    wait_cues(page, cue)
    seen = wait_ink(page)
    extent = seen.extent
    width, _ = seen.size
    return {'cx': (extent['left'] + extent['right']) / 2, 'bottom': extent['bottom'], 'left': extent['left'], 'right': extent['right'],
            'height': extent['bottom'] - extent['top'], 'scale': width / W, 'canvas': width, 'opacity': seen.opacity, 'look': seen}


def painted(page, cue):
    wait_cues(page, cue)
    return wait_ink(page).painted


def check_place(page, cue, what):
    found = measure(page, cue)
    check(abs(found['cx'] - 0.5) <= 0.02, f'{what}: 글자 가운데 x가 {found["cx"]:.3f}입니다')
    check(abs(found['bottom'] - POS[1] / H) <= 0.03, f'{what}: 글자 아래 끝이 {found["bottom"]:.3f}입니다(기대 {POS[1] / H:.3f})')
    check(abs(found['height'] - 120 / H) <= 0.02, f'{what}: 한 줄 높이가 {found["height"]:.3f}입니다(기대 {120 / H:.3f})')
    share = found['look'].painted
    check(share > 0.1, f'{what}: 글자가 화면 맨 위에 칠해지지 않았습니다(바뀐 화소 {share:.3f})')
    return found


def overlay(env, page, ctx):
    target, font, cues = project(env, 'overlay', [('EN', EN)])
    cue = cues['EN']
    held = []
    path = urlsplit(env.dev.call('GET', f'/api/media/{font["id"]}')['url']).path
    pattern = lambda url: urlsplit(url).path == path and font['storage_key'].replace('/', '%2F') in url
    page.route(pattern, lambda route: held.append(route))
    open_text(env, page, target)
    seek(page, 120)
    wait_cues(page, cue)
    check(ink(page, wait=False) == [], '글꼴이 오기 전인데 글자를 그립니다')
    page.screenshot(path=str(ctx['out'] / f'text-font-loading-{ctx["width"]}.png'))
    check(held, '글꼴 파일 요청이 없습니다')
    for route in held:
        route.continue_()
    page.unroute(pattern)
    found = check_place(page, cue, '120프레임')
    check(found['look'].yellow >= 300, f'노란 글자색이 그려지지 않았습니다({found["look"].yellow}화소)')
    check(found['opacity'] >= 0.98, f'120프레임 opacity가 {found["opacity"]}입니다')
    page.screenshot(path=str(ctx['out'] / f'text-overlay-{ctx["width"]}.png'))
    for frame in (30, 200):
        seek(page, frame)
        check(cue_ids(page) == [] and ink(page) == [], f'{frame}프레임에 글자가 남아 있습니다')
    frame = seek(page, 75)
    expected = (frame - 60) / FPS * 1000 / 501
    opacity = measure(page, cue)['opacity']
    check(0.2 <= opacity <= 0.8 and abs(opacity - expected) <= 0.02, f'페이드 가운데 opacity가 {opacity:.3f}입니다(기대 {expected:.3f})')
    seek(page, 120)


def language(env, page, ctx):
    target, _, cues = project(env, 'ko-empty', [('KO', ''), ('EN', EN)])
    open_text(env, page, target)
    seek(page, 120)
    wait_cues(page, cues['EN'])
    wait_ink(page)
    check(cue_ids(page) == [cues['EN']], f'cue가 있는 첫 언어가 보이지 않습니다: {cue_ids(page)}')
    group = page.get_by_role('radiogroup', name='미리보기 언어')
    check(group.count() == 0, 'cue가 한 언어뿐인데 언어 고르기가 있습니다')
    target, font, cues = project(env, 'both', [('KO', KO), ('EN', EN)])
    open_text(env, page, target)
    seek(page, 120)
    first, other = 'KO', 'EN'
    check_head(page, '언어 고르기')
    wait_cues(page, cues[first])
    wait_ink(page)
    check(cue_ids(page) == [cues[first]], f'처음 언어({first})의 글이 다릅니다: {cue_ids(page)}')
    pick(page, other)
    wait_cues(page, cues[other])
    wait_ink(page)
    check(cue_ids(page) == [cues[other]], f'{other}로 바꾼 글이 다릅니다: {cue_ids(page)}')
    check(group.get_by_role('radio', name=other).evaluate('el => el === document.activeElement'), '언어를 누른 뒤 초점이 그 칸에 없습니다')
    check_chips(group, '미리보기 언어', one_line=True)
    page.screenshot(path=str(ctx['out'] / f'text-lang-{ctx["width"]}.png'))
    pick(page, first)
    wait_cues(page, cues[first])
    wait_ink(page)
    check(cue_ids(page) == [cues[first]], f'{first}로 돌아오지 않습니다')


def language_keys(env, page, ctx):
    target, _, _ = project(env, 'both', [('KO', KO), ('EN', EN)])
    open_text(env, page, target)
    seek(page, 120)
    check_radio_keys(page, page.get_by_role('radiogroup', name='미리보기 언어'), '미리보기 언어')


def fullscreen(env, page, ctx):
    target, font, cues = project(env, 'both', [('KO', KO), ('EN', EN)])
    open_text(env, page, target)
    seek(page, 120)
    pick(page, 'KO')
    before = measure(page, cues['KO'])
    button = page.get_by_role('button', name='전체 화면')
    button.click()
    page.wait_for_function('() => !!document.fullscreenElement')
    page.wait_for_function('(s) => document.querySelector(".pv-text canvas").getBoundingClientRect().width > s', arg=before['canvas'] + 1, timeout=5000)
    check_place(page, cues['KO'], '전체 화면')
    check_head(page, '전체 화면')
    page.screenshot(path=str(ctx['out'] / f'text-fullscreen-{ctx["width"]}.png'))
    leave = page.get_by_role('button', name='전체 화면 종료')
    check(leave.evaluate('el => el === document.activeElement'), '전체 화면에서 첫 초점이 종료 단추에 없습니다')
    page.keyboard.press('Escape')
    page.wait_for_function('() => !document.fullscreenElement')
    check(button.evaluate('el => el === document.activeElement'), '전체 화면 종료 뒤 초점이 단추에 없습니다')
    page.keyboard.press('Enter')
    page.wait_for_function('() => !!document.fullscreenElement')
    page.keyboard.press('Enter')
    page.wait_for_function('() => !document.fullscreenElement')
    check(button.evaluate('el => el === document.activeElement'), 'Enter로 나온 뒤 초점이 단추에 없습니다')


def narrow(env, page, ctx):
    target, font, cues = project(env, 'long', [('KO', KO), ('EN', LONG_EN)], {**STYLE, 'max_width': 1600, 'border_style': 3, 'outline': {'color': '#000000', 'width': 12}}, still=True)
    open_text(env, page, target)
    seek(page, 120)
    group = page.get_by_role('radiogroup', name='미리보기 언어')
    pick(page, 'EN')
    found = measure(page, cues['EN'])
    check(found['right'] - found['left'] <= 1600 / W + 0.02 and found['height'] >= 1.8 * 120 / H,
          f'max_width 안에서 줄이 바뀌지 않았습니다: {found["left"]:.3f}~{found["right"]:.3f}, 높이 {found["height"]:.3f}')
    check(abs(found['bottom'] - POS[1] / H) <= 0.03 and abs(found['cx'] - 0.5) <= 0.02, f'여러 줄 글의 기준점이 다릅니다: {found}')
    check_chips(group, '좁은 폭 미리보기 언어', one_line=True)
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '좁은 폭에서 가로 넘침이 있습니다')
    check_head(page, '좁은 폭')
    check(page.locator('.pv .transport > :first-child').inner_text() == '', '재생 줄 왼쪽 칸이 비어 있지 않습니다')
    black = found['look'].count(lambda r, g, b: (r <= 8) & (g <= 8) & (b <= 8))
    check(black >= 500, f'상자 바탕이 그려지지 않습니다(검은 화소 {black})')
    page.screenshot(path=str(ctx['out'] / f'text-narrow-{ctx["width"]}.png'))


def font_error(env, page, ctx):
    target, font, cues = project(env, 'overlay', [('EN', EN)])
    page.route(f'**/api/media/{font["id"]}/url', lambda route: route.fulfill(status=500, content_type='application/json', body='{}'))
    with page.expect_response(f'**/api/media/{font["id"]}/url'):
        open_text(env, page, target)
    seek(page, 120)
    check(painted(page, cues['EN']) > 0.1, '글꼴을 못 받았을 때 글자가 보이지 않습니다')
    page.screenshot(path=str(ctx['out'] / f'text-font-error-{ctx["width"]}.png'))


def resize(env, page, ctx):
    target, font, cues = project(env, 'both', [('KO', KO), ('EN', EN)])
    open_text(env, page, target)
    seek(page, 120)
    group = page.get_by_role('radiogroup', name='미리보기 언어')
    group.get_by_role('radio', name='EN').click()
    wide = check_place(page, cues['EN'], '넓은 폭')
    for width in (1024, 834, 390, 360, 1440):
        page.set_viewport_size({'width': width, 'height': 1000})
        page.wait_for_timeout(300)
        page.locator('.pv-stage').scroll_into_view_if_needed()
        found = check_place(page, cues['EN'], f'{width}로 바꾼 뒤')
        check(group.get_by_role('radio', name='EN').get_attribute('aria-checked') == 'true', f'{width}: 고른 언어가 바뀌었습니다')
        check_head(page, f'{width}')
        if width == 360:
            check(found['scale'] < wide['scale'], '좁은 폭에서 글자가 줄지 않았습니다')


def box_multiline(env, page, ctx):
    boxed = {**STYLE, 'anim_in': {'type': 'none', 'dur': 0}, 'border_style': 3, 'outline': {'color': '#0000FF', 'width': 16}, 'shadow': False, 'line_gap': 0}
    for key, what, text, style in (('box-break', '명시 줄바꿈', 'gypsy puppy\ngypsy puppy', boxed),
                                   ('box-wrap', '자동 줄바꿈', 'gypsy puppy gypsy puppy', {**boxed, 'max_width': 800})):
        target, font, cues = project(env, key, [('EN', text)], style, still=True)
        cue = cues['EN']
        open_text(env, page, target)
        seek(page, 120)
        seen = measure(page, cue)['look']
        red, green, blue = (seen.shown[..., i] for i in range(3))
        glyphs = (red > 230) & (green > 230) & (blue < 60)
        rows = bands(glyphs, 2)
        check(len(rows) == 2, f'{what}: 두 줄이 아닙니다: {rows}')
        height, width = glyphs.shape
        first, second = rows
        x0, x1 = round(max(first['left'], second['left']) * width) + 2, round(min(first['right'], second['right']) * width) - 2
        page.screenshot(path=str(ctx['out'] / f'text-{key}-{ctx["width"]}.png'))
        for y in range(round((first['top'] + first['bottom']) / 2 * height), round((second['top'] + second['bottom']) / 2 * height)):
            row = seen.shown[y, x0:x1]
            bare = int((np.abs(row - np.array((20, 24, 32))).max(axis=1) <= 12).sum())
            check(bare <= len(row) * 0.05, f'{what}: 두 줄 상자 사이에 빈틈이 있습니다(y={y}, {bare}/{len(row)})')


def fade_imported(env, page, ctx):
    fade_in, fade_out = 500, 800
    cue_fields = {'pos': POS, 'size': 120, 'color': None, 'alignment': 2, 'layer': 0,
                  'ass_overrides': [{'at': 0, 'tags': [{'name': 'q', 'value': 2}, {'name': 'fad', 'value': [fade_in, fade_out]}]}]}
    target, _, cues = project(env, 'imported', [('EN', EN)], {'font': 'Gaegu-Bold', 'outline': None, 'shadow': False, 'bold': 0},
                              extra=cue_fields)
    cue = cues['EN']
    open_text(env, page, target)
    ms = lambda frames: frames / FPS * 1000
    for what, at, expected in (('들어오는 페이드', 75, lambda f: ms(f - 60) / fade_in), ('나가는 페이드', 156, lambda f: ms(180 - f) / fade_out)):
        frame = seek(page, at)
        opacity = measure(page, cue)['opacity']
        check(0.2 <= opacity <= 0.8 and abs(opacity - expected(frame)) <= 0.02, f'{what} 가운데 opacity가 {opacity:.3f}입니다(기대 {expected(frame):.3f})')
        page.screenshot(path=str(ctx['out'] / f'text-fade-imported-{at}-{ctx["width"]}.png'))
    seek(page, 110)
    check(measure(page, cue)['opacity'] == 1, f'페이드 밖 opacity가 {measure(page, cue)["opacity"]}입니다')


ERROR_ALLOW = ({'rule': 'console-error', 'selector': 'console', 'why': '글꼴 주소 요청의 500을 시험에서 의도적으로 반환'},)
STATES = [
    ('text-overlay', overlay, [1440], ()),
    ('text-lang', language, [1440], ()),
    ('text-tab-15', language_keys, [1440], ()),
    ('text-fullscreen', fullscreen, [1440], ()),
    ('text-narrow-16', narrow, [360], ()),
    ('text-error-17', font_error, [1440], ERROR_ALLOW),
    ('text-resize-18', resize, [1440], ()),
    ('text-fade-imported', fade_imported, [1440], ()),
    ('text-box-multiline', box_multiline, [1440], ()),
]
