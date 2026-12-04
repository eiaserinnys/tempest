import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_final as final  # noqa: E402
import probe_library as library  # noqa: E402
import probe_shorts as shorts  # noqa: E402
from probe_media import Seed  # noqa: E402
from probe_support import ServerProcess  # noqa: E402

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
