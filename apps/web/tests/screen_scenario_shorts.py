import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_editor as editor  # noqa: E402
import probe_final as final  # noqa: E402
import probe_library as library  # noqa: E402
import probe_shorts as shorts  # noqa: E402
from probe_media import Seed  # noqa: E402
from probe_shorts_seed import Shorts  # noqa: E402
from probe_support import ServerProcess, check, json_route  # noqa: E402

WIDTHS = [1440, 360]
THEMES = ['dark']
FAILED_CONSOLE = {'rule': 'console-error', 'selector': 'console', 'why': '실패 응답을 일부러 만든 상태'}
TOAST = ({'rule': 'overlap', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림이 화면 흐름 밖에서 아래 판을 덮는 것은 의도한 겹침'},
         {'rule': 'contrast', 'selector': ':not(.toast, .toast *)', 'why': '떠 있는 알림의 그림자가 덮은 아래 판 글자'})
ALLOW = {
    'failed': (FAILED_CONSOLE,),
    'conflict': ({'rule': 'console-error', 'selector': 'console', 'why': '다른 쪽이 먼저 고쳤다는 409를 일부러 돌려준 상태'},),
    'toast': TOAST,
    'dialog': ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 되돌리기 확인 창이 뒤 화면을 덮는 것은 의도한 겹침'},
               {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 확인 창의 그림자가 덮은 뒤 화면 글자'}),
}

TOAST_IN_VIEW_JS = '''() => {
  const toast = document.querySelector('.toast').getBoundingClientRect();
  const head = document.querySelector('.ptop').getBoundingClientRect();
  return { top: Math.round(toast.top), bottom: Math.round(toast.bottom), head: Math.round(head.bottom), height: innerHeight, scrolled: scrollY };
}'''


def check_toast_in_view(page):
    page.get_by_text('서버에 저장하지 못했어요').wait_for()
    box = page.evaluate(TOAST_IN_VIEW_JS)
    check(box['scrolled'] > 0, '아래로 스크롤하지 않은 채 저장이 실패했습니다(시험 전제 깨짐)')
    check(box['top'] >= box['head'] and box['bottom'] <= box['height'], f'스크롤한 뒤 저장 실패 알림이 화면 밖에 있습니다({box})')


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


def scenario(probe):
    server = ServerProcess()
    google = ServerProcess('google', server)
    probe.servers.extend([google, server])
    env = library.Env(server, google, Seed(server, google))
    probe.context_options(locale='ko-KR', reduced_motion='reduce')

    def with_env(fn):
        def run(page, ctx):
            fn(env, page, ctx)
            page.evaluate('() => window.scrollTo(0, 0)')
        return run

    for module in (shorts, final):
        for name, fn, tags in module.STATES:
            probe.state(name, with_env(fn), widths=WIDTHS, themes=THEMES, allow=tuple(item for tag in tags for item in ALLOW[tag]))
    probe.state('shorts-resize', with_env(shorts.resize), widths=[1440], themes=THEMES)
    scrolled_failure = ALLOW['failed'] + ALLOW['toast']
    probe.state('shorts-toast-scrolled', lambda page, ctx: shorts_toast_scrolled(env, page, ctx), widths=[360], themes=THEMES, allow=scrolled_failure)
    probe.state('editor-toast-scrolled', lambda page, ctx: editor_toast_scrolled(env, page, ctx), widths=[360], themes=THEMES, allow=scrolled_failure)
