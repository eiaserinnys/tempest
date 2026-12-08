import time

from probe_like import away, heart, pressed, row, seen, NAMES
from probe_media import label_scenes
from probe_support import check

CATEGORY = '앞뒤 씬 좋아요 시험'
NARROW_THUMB = 85
BADGES_JS = '''(tile) => { const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const thumb = tile.querySelector('.thumb'); const line = parseFloat(getComputedStyle(thumb).borderTopWidth);
  return { thumb: box(thumb), line, badges: [...tile.querySelectorAll('.badge')].map((el) => ({ name: el.className, ...box(el) })),
    corner: [...tile.querySelectorAll('.tile-corner > *')].map(box) }; }'''


def seed(env):
    if not hasattr(env, 'near_data'):
        origin = env.dev.project('앞뒤 씬 원본', 'longform', CATEGORY)
        media = env.seed.media(origin, NAMES[0])
        first, long, *rest = label_scenes(env.dev, media)
        view = env.dev.call('GET', f'/api/projects/{origin["id"]}/doc')
        ops = [{'op': 'scene.merge', 'target_id': long['id'], 'args': {'other_id': other['id']}} for other in rest]
        env.dev.call('POST', f'/api/projects/{origin["id"]}/batch', {'base_version': view['version'], 'batch_id': f'near-{time.time_ns()}', 'ops': ops})
        env.near_data = {'origin': origin, 'scenes': [first, long]}
    for scene in env.near_data['scenes']:
        env.dev.call('PUT', f'/api/scenes/{scene["id"]}/like', {'liked': False})
    return env.near_data


def end_gap(found):
    return (found['thumb']['right'] - max(item['right'] for item in found['corner']),
            found['thumb']['bottom'] - max(item['bottom'] for item in found['corner']))


def check_badges(tiles, expected, state):
    for index in range(tiles.count()):
        found = tiles.nth(index).evaluate(BADGES_JS)
        thumb, line, badges = found['thumb'], found['line'], found['badges']
        size = f'{thumb["width"]:.0f}x{thumb["height"]:.0f}'
        gap = end_gap(found)
        check(all(abs(a - b) <= 0.5 for a, b in zip(gap, expected)), f'{state} {size} {index}번: 배지 줄이 다른 씬 타일과 같은 자리가 아닙니다: {gap} / {expected}')
        for at, one in enumerate(badges):
            check(one['left'] >= thumb['left'] + line and one['right'] <= thumb['right'] - line and one['top'] >= thumb['top'] + line and one['bottom'] <= thumb['bottom'] - line,
                  f'{state} {size} {index}번: 배지가 썸네일 안쪽 끝을 넘습니다: {one}')
            for two in badges[at + 1:]:
                check(one['right'] <= two['left'] or two['right'] <= one['left'] or one['bottom'] <= two['top'] or two['bottom'] <= one['top'],
                      f'{state} {size} {index}번: 배지가 겹칩니다: {one["name"]} / {two["name"]}')
        names = ' '.join(item['name'] for item in badges)
        check('dur' not in names.split() and 'scrub-time' not in names.split(), f'{state} {index}번: 작은 타일에 길이나 시각 배지를 그립니다: {names}')


def point(page, thumb, ratio):
    box = thumb.bounding_box()
    page.mouse.move(box['x'] + box['width'] * ratio, box['y'] + box['height'] / 3, steps=3)


def check_near(env, page, expected, where):
    near = page.locator('.lib-detail .near .scene-tile')
    near.nth(1).wait_for()
    near.first.evaluate('el => el.scrollIntoView({block: "center"})')
    first, long = near.nth(0), near.nth(1)
    check(long.locator('.thumb').get_attribute('aria-label').endswith(' 10.0초'), f'{where}: 긴 씬의 길이가 썸네일 이름에 없습니다')
    away(page)
    check_badges(near, expected, f'{where} 가만히')
    heart(long).hover()
    check(seen(long) == '1', f'{where}: 하트에 올려도 보이지 않습니다')
    check_badges(near, expected, f'{where} 하트 hover')
    heart(long).click()
    away(page)
    check(pressed(long) == 'true' and seen(long) == '1' and seen(first) == '0', f'{where}: 좋아요인 하트만 늘 보여야 합니다')
    check(first.locator('.thumb').get_attribute('aria-pressed') == 'true', f'{where}: 하트를 누르자 고른 씬이 바뀌었습니다')
    check_badges(near, expected, f'{where} 좋아요 켬')
    point(page, long.locator('.thumb'), 0.1)
    long.locator('.scrub-line').wait_for()
    before = long.locator('img').get_attribute('src')
    point(page, long.locator('.thumb'), 0.9)
    check(long.locator('img').get_attribute('src') != before, f'{where}: 스크럽이 그림을 바꾸지 않습니다')
    check_badges(near, expected, f'{where} 스크럽 중')
    page.screenshot(path=str(env.near_out / f'like-near-scrub-{where}.png'))
    away(page)
    page.screenshot(path=str(env.near_out / f'like-near-{where}.png'))
    long.locator('.thumb').focus()
    page.keyboard.press('Tab')
    check(heart(long).evaluate('el => el === document.activeElement') and seen(long) == '1', f'{where}: 썸네일 다음 Tab이 하트가 아닙니다')
    page.keyboard.press('Space')
    check(pressed(long) == 'false', f'{where}: 키보드로 좋아요를 끄지 못합니다')
    away(page)
    long.locator('.thumb').click()
    page.locator('.lib-detail .near .scene-tile .thumb[aria-pressed="true"][aria-label$=" 10.0초"]').wait_for()


def related(env, page, ctx):
    found = seed(env)
    env.near_out = ctx['out']
    page.goto(f'{env.dev.url}/library?scope={found["origin"]["category_id"]}')
    tiles = page.get_by_role('region', name=NAMES[0]).locator('.scene-tile')
    tiles.first.locator('.thumb').click()
    other = tiles.first.evaluate(BADGES_JS)
    expected = end_gap(other)
    check_near(env, page, expected, str(ctx['width']))
    if ctx['width'] != 1440:
        return
    handle = page.get_by_role('separator', name='라이브러리 상세 크기')
    box = handle.bounding_box()
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 400, y, steps=6)
    page.mouse.up()
    tiles.first.locator('.thumb').click()
    width = page.locator('.lib-detail .near .thumb').first.bounding_box()['width']
    check(width <= NARROW_THUMB, f'상세 칸을 끝까지 줄여도 작은 타일이 되지 않습니다: {width}')
    check_near(env, page, expected, '1440-min')
    handle.dblclick()


STATES = [('like-near', related, [1025, 1100, 1200, 1440, 360], ())]
