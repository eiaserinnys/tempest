import re
from urllib.parse import parse_qs, urlsplit

import probe_shorts as shorts
from probe_shorts_seed import ASS_LEFT, ASS_SOURCE, ASS_SUB, ASS_TITLE, Shorts
from probe_support import LONG_TITLE, check

TEXT_BOXES_JS = '''(needle) => {
  const stage = document.querySelector('.vstage');
  const frame = stage.getBoundingClientRect();
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  const found = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.includes(needle) || node.parentElement.closest('[aria-hidden="true"]')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width > 0 && getComputedStyle(node.parentElement).visibility === 'visible') {
      found.push({ top: (box.top - frame.top) / frame.height, bottom: (box.bottom - frame.top) / frame.height,
                   left: (box.left - frame.left) / frame.width, right: (box.right - frame.left) / frame.width });
    }
  }
  return found;
}'''
FONTS_READY_JS = '() => { const cues = [...document.querySelectorAll(".vstage .pv-cue")]; return cues.length > 0 && cues.every((el) => el.style.fontFamily.includes("tempest-font-")); }'
NO_FOCUS_IN_TEXT_JS = '() => document.querySelectorAll(".vstage .pv-text :is(a, button, input, textarea, [tabindex])").length === 0'
ON_TOP_JS = '(el) => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); }'


def boxes(page, needle):
    return page.evaluate(TEXT_BOXES_JS, needle)


def shown(page, needle):
    page.wait_for_function(f'(needle) => ({TEXT_BOXES_JS})(needle).length > 0', arg=needle, timeout=5000)
    return boxes(page, needle)


def shot(page, ctx, name):
    target = page if ctx['width'] >= 1000 else page.locator('.mon')
    target.screenshot(path=str(ctx['out'] / f'{name}-{ctx["width"]}.png'))


def check_title_top(page, what):
    title = shown(page, ASS_TITLE)
    check(all(box['top'] >= 0 and box['bottom'] <= 0.25 for box in title), f'{what}: 제목이 위쪽 4분의 1을 벗어납니다({title})')
    check(len(title) == 2 and all(abs(title[0][side] - title[1][side]) < 0.005 for side in title[0]), f'{what}: 제목 두 층이 한 자리에 겹치지 않습니다({title})')


def check_lower(page, needle, what):
    found = shown(page, needle)
    check(all(box['top'] >= 0.5 and box['bottom'] <= 1 and box['left'] >= 0 and box['right'] <= 1 for box in found), f'{what}: {needle!r}이 아래쪽 절반 안에 없습니다({found})')
    return found


def ass(env, page, ctx):
    target = Shorts(env).ass_project(ctx, 'ASS 자막 미리보기')
    shorts.open_shorts(env, page, target)
    shown(page, ASS_TITLE)
    shot(page, ctx, 'ass-dialogue')
    check_title_top(page, '첫 시점')
    left = check_lower(page, ASS_LEFT.split(' 첫')[0], '첫 시점')
    check(left[0]['right'] < 0.6, f'왼쪽 정렬 대사가 왼쪽에 있지 않습니다({left})')
    check(not boxes(page, ASS_SOURCE), '걸리지 않은 시점에 출처가 보입니다')
    page.wait_for_function(FONTS_READY_JS, timeout=10000)
    shorts.radio(page, '고칠 것', '자막')
    tags = page.locator('.cue-row', has_text=ASS_TITLE).locator('.tag').all_inner_texts()
    check(tags == ['상단', '상단'], f'위 정렬 자막의 자리 표시가 {tags}입니다')
    lane = page.locator('.stl .lh', has_text='상단 제목').locator('xpath=following-sibling::*[1]')
    check(lane.locator('.clip', has_text=ASS_TITLE).count() == 2, '위 정렬 자막이 타임라인 상단 제목 줄에 없습니다')
    page.locator('.cue-row', has_text=ASS_SOURCE).click()
    check_lower(page, ASS_SOURCE, '출처 시점')
    check_lower(page, ASS_SUB, '출처 시점')
    check_title_top(page, '출처 시점')
    shot(page, ctx, 'ass-source')


def own(env, page, ctx):
    target = Shorts(env).project(ctx, '숏츠 자막 미리보기')
    shorts.open_shorts(env, page, target)
    page.locator('.cut-row').nth(0).click()
    shorts.radio(page, '고칠 것', '자막')
    page.locator('.cue-row', has_text='창문을 열자').click()
    title = shown(page, '소영이의 겨울 아침')
    caption = shown(page, '창문을 열자')
    shot(page, ctx, 'own-captions')
    check(len(title) == 1 and len(caption) == 1, f'자막이 이중으로 보입니다({title}, {caption})')
    check(title[0]['bottom'] <= 0.25 and caption[0]['top'] >= 0.5, f'숏츠 자막이 위와 아래 자리에 있지 않습니다({title}, {caption})')
    page.get_by_role('button', name='재생').click()
    shown(page, '눈이 그치지 않아서')
    check(not boxes(page, '창문을 열자'), '재생 중 지난 자막이 남습니다')
    page.get_by_role('button', name='멈춤').click()


def number(env, page, ctx):
    target = Shorts(env).ass_project(ctx, '컷 번호')
    shorts.open_shorts(env, page, target)
    for index in (2, 3, 1, 0):
        page.locator('.cut-row').nth(index).click()
        if index == 1:
            shown(page, ASS_TITLE)
            shot(page, ctx, 'pick02')
        listed = page.locator('.cut-row.on .idx').inner_text()
        head = page.locator('.mon-cut').inner_text()
        found = re.match(r'컷 (\d+)', head)
        check(found is not None and found.group(1) == listed, f'머리 줄 {head!r}과 목록 번호 {listed!r}가 다릅니다')


def knob(env, page, ctx):
    s = Shorts(env)
    target = s.ass_project(ctx, '자막 위 중심 옮기기')
    shorts.open_shorts(env, page, target)
    page.locator('.cut-row').nth(2).click()
    shown(page, ASS_TITLE)
    handle = page.get_by_role('button', name='중심 옮기기')
    stage = page.locator('.vstage').bounding_box()
    box = handle.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.mouse.down()
    page.mouse.move(stage['x'] + stage['width'] * 0.5, stage['y'] + stage['height'] * 0.08, steps=8)
    page.mouse.up()
    shorts.wait_server(lambda: shorts.cut(s, target, 'c_seed1')['motion']['pos'], [0.5, 0.08], '제목 위로 끈 중심')
    check(handle.evaluate(ON_TOP_JS), '자막이 중심 손잡이를 가려 눌리지 않습니다')
    check(handle.evaluate('el => el === document.activeElement'), '끌기 뒤 초점이 손잡이에 없습니다')
    page.keyboard.press('ArrowDown')
    shorts.wait_server(lambda: shorts.cut(s, target, 'c_seed1')['motion']['pos'], [0.5, 0.09], '화살표로 옮긴 중심')
    check(handle.evaluate('el => el === document.activeElement'), '화살표 뒤 초점이 손잡이에 없습니다')
    shot(page, ctx, 'knob-over-title')


def drag_knob(page, x, y):
    handle = page.get_by_role('button', name='중심 옮기기')
    stage = page.locator('.vstage').bounding_box()
    box = handle.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.mouse.down()
    page.mouse.move(stage['x'] + stage['width'] * x, stage['y'] + stage['height'] * y, steps=8)
    page.mouse.up()


def knob_overlay(env, page, ctx):
    s = Shorts(env)
    target = s.ass_project(ctx, '위 트랙 컷 중심 옮기기')
    shorts.open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    shown(page, ASS_TITLE)
    pos = lambda cut_id: shorts.cut(s, target, cut_id)['motion']['pos']
    drawn = lambda: page.locator('.vstage').evaluate('el => [el.style.getPropertyValue("--ox"), el.style.getPropertyValue("--oy")]')
    inspector = lambda: [page.get_by_role('slider', name=f'중심 {axis} 조절').get_attribute('aria-valuetext') for axis in ('가로', '세로')]
    drag_knob(page, 0.3, 0.7)
    shorts.wait_server(lambda: pos('c_over'), [0.3, 0.7], '위 트랙 컷의 끈 중심')
    check(pos('c_seed0') == [0.5, 0.5], f'1번 트랙 컷 중심이 바뀝니다({pos("c_seed0")})')
    check(inspector() == ['0.30', '0.70'], f'속성창 중심이 손잡이 자리와 다릅니다({inspector()})')
    check(drawn() == ['50%', '50%'], f'위 트랙 컷을 골랐다고 아래 그림 자리가 바뀝니다({drawn()})')
    page.keyboard.press('ArrowDown')
    shorts.wait_server(lambda: pos('c_over'), [0.3, 0.71], '화살표로 옮긴 위 트랙 컷 중심')
    check(pos('c_seed0') == [0.5, 0.5], f'화살표가 1번 트랙 컷 중심을 바꿉니다({pos("c_seed0")})')
    shot(page, ctx, 'knob-overlay')


def tab_order(env, page, ctx):
    target = Shorts(env).ass_project(ctx, '자막 층 탭 순서')
    shorts.open_shorts(env, page, target)
    shown(page, ASS_TITLE)
    check(page.evaluate(NO_FOCUS_IN_TEXT_JS), '자막 층에 초점을 받는 요소가 있습니다')
    page.get_by_role('button', name='중심 옮기기').focus()
    page.keyboard.press('Tab')
    check(page.get_by_role('button', name='앞 컷').evaluate('el => el === document.activeElement'), '손잡이 다음 Tab이 앞 컷 단추가 아닙니다')
    page.keyboard.press('Shift+Tab')
    check(page.get_by_role('button', name='중심 옮기기').evaluate('el => el === document.activeElement'), 'Shift+Tab이 손잡이로 돌아오지 않습니다')


def narrow(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, LONG_TITLE)
    shorts.open_shorts(env, page, target)
    shorts.radio(page, '고칠 것', '자막')
    page.locator('.cue-row', has_text='눈이 그치지 않아서').click()
    long_cue = shown(page, '눈이 그치지 않아서')
    check(all(box['left'] >= 0 and box['right'] <= 1 and box['bottom'] <= 1 for box in long_cue), f'긴 자막이 미리보기를 넘칩니다({long_cue})')
    check(page.evaluate(shorts.NO_OVERFLOW_JS), '가로 넘침이 생깁니다')
    number_box = page.locator('.mon-cut').bounding_box()
    check(number_box is not None and number_box['x'] >= 0 and number_box['x'] + number_box['width'] <= ctx['width'], f'머리 줄 컷 번호가 화면을 벗어납니다({number_box})')
    shot(page, ctx, 'long-caption')


def error(env, page, ctx):
    target = Shorts(env).ass_project(ctx, '자막과 불러오기 실패')
    media = env.library()['ready']['id']
    url = env.dev.call('GET', f'/api/media/{media}')['views']['proxy_url']
    key = parse_qs(urlsplit(url).query)['key'][0]

    def fail(route):
        if parse_qs(urlsplit(route.request.url).query).get('key', [None])[0] == key:
            route.fulfill(status=403, body='expired')
        else:
            route.continue_()

    page.route(f'**{urlsplit(url).path}**', fail)
    shorts.open_shorts(env, page, target)
    page.get_by_text('이 컷을 불러오지 못했어요').wait_for(timeout=15000)
    retry = page.get_by_role('button', name='다시 시도')
    check(retry.evaluate(ON_TOP_JS), '다시 시도 단추가 다른 층에 가립니다')
    check(page.evaluate('() => Boolean(document.querySelector(".vstage .pv-text").compareDocumentPosition(document.querySelector(".vstage .pv-feedback")) & Node.DOCUMENT_POSITION_FOLLOWING)'),
          '자막 층이 실패 안내보다 위에 그려집니다')
    shot(page, ctx, 'load-failed')


def resize(env, page, ctx):
    target = Shorts(env).ass_project(ctx, '자막 창 크기')
    shorts.open_shorts(env, page, target)
    shown(page, ASS_TITLE)
    for width in (390, 1440):
        page.set_viewport_size({'width': width, 'height': 1000})
        page.wait_for_timeout(300)
        check_title_top(page, f'창 {width}')
        check_lower(page, ASS_LEFT.split(' 첫')[0], f'창 {width}')
        check(page.evaluate(shorts.NO_OVERFLOW_JS), f'창 {width}: 가로 넘침이 생깁니다')


STATES = [
    ('shorts-cap-ass', ass, [1440, 390], ()), ('shorts-cap-own', own, [1440, 390], ()), ('shorts-cap-number', number, [1440, 390], ()),
    ('shorts-cap-knob', knob, [1440], ('knob',)), ('shorts-cap-knob-overlay', knob_overlay, [1440], ('knob',)), ('shorts-cap-tab', tab_order, [1440], ()), ('shorts-cap-narrow', narrow, [390, 360], ()),
    ('shorts-cap-error', error, [1440], ('failed', 'veil')), ('shorts-cap-resize', resize, [1440], ()),
]
