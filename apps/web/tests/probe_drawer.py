import probe_insert as insert
import probe_shorts as shorts
from probe_support import check, json_route


def files_failed(env, page, ctx):
    target = insert.project(env, ctx, '파일 격자 실패')
    page.set_default_timeout(10000)
    page.route('**/api/scenes*', json_route(500, {'error': 'boom'}))
    insert.open_shorts(env, page, ctx, target)
    shorts.radio(page, '왼쪽 보기', '라이브러리')
    alert = page.locator('.drawer').get_by_role('alert')
    alert.wait_for()
    retry = alert.get_by_role('button', name='다시 시도')
    text = page.locator('.drawer').inner_text()
    check(retry.is_visible() and '맞는 파일이 없어요' not in text and '아직 담은 파일이 없어요' not in text, f'파일 실패 안내가 다릅니다: {text}')
    check(page.evaluate(insert.NO_OVERFLOW_JS) and alert.evaluate('el => [el, ...el.children].every((n) => n.scrollWidth <= n.clientWidth + 1)'), '실패 안내가 넘칩니다')
    page.screenshot(path=str(ctx['out'] / f'files-failed-{ctx["width"]}.png'))
    page.unroute('**/api/scenes*')
    retry.click()
    page.wait_for_function('() => document.querySelectorAll(".drawer .file-tile").length >= 3')
    check(alert.count() == 0 and page.get_by_role('searchbox', name='파일 찾기').evaluate(insert.FOCUSED_JS), '다시 시도 뒤 격자로 돌아오지 않거나 초점이 사라집니다')


STATES = [
    ('insert-scenes-failed', files_failed, [1440, 1025, 360], 'dark', ('failed',)),
]
