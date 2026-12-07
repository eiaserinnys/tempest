import time

import probe_bin as bins
from probe_support import LONG_FILE, check

CATEGORY = '씬 찾기 시험'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
FAILED_CONSOLE = {'rule': 'console-error', 'selector': 'console', 'why': '작업 조회 실패 응답을 일부러 만든 상태'}


def seeded(env, ctx, kind='trailer'):
    project = env.dev.project(f'씬 찾기 {ctx["width"]} {time.time_ns() % 100000}', kind, CATEGORY)
    name = f'{time.time_ns() % 100000}_{LONG_FILE}'
    return project, env.seed.media(project, name, 'detecting'), name


def finish(env, page, media):
    page.wait_for_timeout(500)
    env.seed.worker.finish_detect(media['id'], env.dev)


def library_row(env, page, ctx):
    page.set_default_timeout(10000)
    project, media, name = seeded(env, ctx)
    page.goto(f'{env.dev.url}/library?scope={project["category_id"]}')
    row = page.get_by_role('region', name=name)
    row.get_by_text('씬 찾는 중').wait_for()
    check(row.locator('.thumb.skeleton').count() > 0 and row.get_by_text('씬이 없어요').count() == 0 and row.get_by_text('씬 0').count() == 0,
          '씬을 찾는 소스 줄에 뼈대 대신 빈 안내가 보입니다')
    check(page.evaluate(NO_OVERFLOW_JS), '씬을 찾는 소스 줄에서 문서 가로 넘침이 생깁니다')
    page.screenshot(path=str(ctx['out'] / f'detecting-library-{ctx["width"]}.png'))
    for width in (360, 1440, ctx['width']):
        page.set_viewport_size({'width': width, 'height': page.viewport_size['height']})
        check(row.get_by_text('씬 찾는 중').is_visible() and page.evaluate(NO_OVERFLOW_JS), f'{width} 폭으로 바꾼 뒤 씬 찾는 중 줄이 깨집니다')
    finish(env, page, media)
    row.locator('button.thumb').wait_for()
    check(row.get_by_text('씬 찾는 중').count() == 0 and row.get_by_text('씬 1', exact=True).count() == 1, '씬 찾기가 끝나도 줄이 통 씬 하나로 바뀌지 않습니다')
    page.screenshot(path=str(ctx['out'] / f'detected-library-{ctx["width"]}.png'))


def source_screen(env, page, ctx):
    page.set_default_timeout(10000)
    _, media, _ = seeded(env, ctx)
    page.goto(f'{env.dev.url}/m/{media["id"]}')
    page.get_by_text('씬 찾는 중').wait_for()
    check(page.get_by_text('나뉜 씬이 없어요').count() == 0 and page.get_by_role('button', name='씬 다시 찾기').count() == 0,
          '씬을 찾는 원본 화면에 빈 안내나 다시 찾기 단추가 보입니다')
    check(page.evaluate(NO_OVERFLOW_JS), '씬을 찾는 원본 화면에서 문서 가로 넘침이 생깁니다')
    page.screenshot(path=str(ctx['out'] / f'detecting-source-{ctx["width"]}.png'))
    finish(env, page, media)
    page.locator('.srow').first.wait_for()
    page.get_by_role('button', name='씬 다시 찾기').wait_for()
    check(page.locator('.srow').count() == 1 and page.get_by_text('씬 찾는 중').count() == 0, '씬 찾기가 끝나도 원본 화면이 통 씬 하나로 바뀌지 않습니다')


def editor_panel(env, page, ctx):
    for kind, open_editor in (('trailer', bins.open_trailer), ('ssy_shorts', bins.open_shorts)):
        project, media, name = seeded(env, ctx, kind)
        open_editor(env, page, project)
        bins.pick_file(page, name)
        panel = page.locator('.src-panel')
        panel.get_by_text('씬 찾는 중').wait_for()
        check(panel.get_by_text('씬이 없어요').count() == 0, f'{kind}: 씬을 찾는 파일 칸에 「씬이 없어요」가 보입니다')
        page.screenshot(path=str(ctx['out'] / f'detecting-panel-{kind}.png'))
        finish(env, page, media)
        panel.get_by_text('씬 찾는 중').wait_for(state='detached')
        check(bins.scene_tiles(page).count() == 2, f'{kind}: 씬 찾기가 끝난 파일 칸이 「전체」와 통 씬 하나가 아닙니다: {bins.scene_tiles(page).count()}')


def jobs_failed(env, page, ctx):
    page.set_default_timeout(10000)
    project, media, name = seeded(env, ctx)
    page.route('**/api/media/*/jobs', lambda route: route.fulfill(status=500, body='{}'))
    page.goto(f'{env.dev.url}/library?scope={project["category_id"]}')
    row = page.get_by_role('region', name=name)
    row.get_by_text('씬이 없어요').wait_for()
    check(row.get_by_text('씬 찾는 중').count() == 0, '작업 조회가 실패했는데 씬 찾는 중으로 보입니다')
    page.goto(f'{env.dev.url}/m/{media["id"]}')
    page.get_by_text('나뉜 씬이 없어요').wait_for()
    check(page.get_by_role('button', name='씬 다시 찾기').count() == 1, '작업 조회가 실패하면 원본 화면의 다시 찾기 단추가 사라집니다')
    env.seed.worker.finish_detect(media['id'], env.dev)


STATES = [
    ('detecting-library', library_row, [1440, 360], ()), ('detecting-source', source_screen, [1440, 360], ()),
    ('detecting-panel', editor_panel, [1440], ()), ('detecting-error-17', jobs_failed, [1440], (FAILED_CONSOLE,)),
]
