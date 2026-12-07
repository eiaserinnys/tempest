import re
import time

import probe_bin as bins
from probe_support import LONG_FILE, check

CATEGORY = '씬 찾기 시험'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
DRAWN_JS = 'el => el.complete && el.naturalWidth > 0'
RECORD_JS = '''() => {
  const rec = {frames: 0, blank: 0, bare: 0, drawn: false};
  const until = performance.now() + 20000;
  window.__flash = rec;
  const loop = () => {
    const rows = document.querySelectorAll('.srow');
    if (rows.length) {
      rec.frames++;
      if (document.querySelector('.srow .thumb-blank')) rec.blank++;
      if ([...document.querySelectorAll('.bscene')].some(el => !el.querySelector('img'))) rec.bare++;
      const images = [...document.querySelectorAll('.srow .sthumb img, .bscene img')];
      rec.drawn = images.length >= rows.length * 2 && images.every(i => i.complete && i.naturalWidth > 0);
    }
    if (!rec.drawn && performance.now() < until) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}'''
FAILED_CONSOLE = {'rule': 'console-error', 'selector': 'console', 'why': '작업 조회 실패 응답을 일부러 만든 상태'}


def seeded(env, ctx, kind='longform'):
    project = env.dev.project(f'씬 찾기 {ctx["width"]} {time.time_ns() % 100000}', kind, CATEGORY)
    name = f'{time.time_ns() % 100000}_{LONG_FILE}'
    return project, env.seed.media(project, name, 'detecting'), name


def finish(env, page, media):
    page.wait_for_timeout(500)
    env.seed.worker.finish_detect(media['id'], env.dev)


def check_pictures(page, holder, count, where):
    images = page.locator(f'{holder} img')
    images.nth(count - 1).wait_for(state='attached')
    for index in range(count):
        image = images.nth(index)
        image.scroll_into_view_if_needed()
        page.wait_for_function(DRAWN_JS, arg=image.element_handle())
    check(images.count() == count and page.locator(f'{holder} .thumb-blank').count() == 0, f'{where}: 씬 그림 대신 빈 카메라가 보입니다')


def library_row(env, page, ctx):
    page.set_default_timeout(10000)
    project, media, name = seeded(env, ctx)
    jobs_asked = []
    page.on('request', lambda request: jobs_asked.append(request.url) if re.search(r'/api/media/[^/]+/jobs', request.url) else None)
    page.goto(f'{env.dev.url}/library?scope={project["category_id"]}')
    row = page.get_by_role('region', name=name)
    row.get_by_text('씬 찾는 중').wait_for()
    check(not jobs_asked, f'라이브러리에 들어가며 작업을 따로 물었습니다: {jobs_asked}')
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
    env.seed.worker.finish_clips(media['id'], env.dev)


def source_screen(env, page, ctx):
    page.set_default_timeout(10000)
    _, media, _ = seeded(env, ctx)
    page.goto(f'{env.dev.url}/m/{media["id"]}')
    page.get_by_text('씬 찾는 중').wait_for()
    check(page.get_by_text('나뉜 씬이 없어요').count() == 0 and page.get_by_role('button', name='씬 다시 찾기').count() == 0,
          '씬을 찾는 원본 화면에 빈 안내나 다시 찾기 단추가 보입니다')
    check(page.evaluate(NO_OVERFLOW_JS), '씬을 찾는 원본 화면에서 문서 가로 넘침이 생깁니다')
    page.screenshot(path=str(ctx['out'] / f'detecting-source-{ctx["width"]}.png'))
    page.evaluate(RECORD_JS)
    finish(env, page, media)
    page.wait_for_function('() => window.__flash.drawn')
    flash = page.evaluate('() => window.__flash')
    check(flash['blank'] == 0 and flash['bare'] == 0, f'씬 찾기를 마친 직후 그림 없는 씬 줄이나 경계 상자가 보입니다: {flash}')
    page.locator('.srow').first.wait_for()
    page.get_by_role('button', name='씬 다시 찾기').wait_for()
    check(page.locator('.srow').count() == 1 and page.get_by_text('씬 찾는 중').count() == 0, '씬 찾기가 끝나도 원본 화면이 통 씬 하나로 바뀌지 않습니다')
    check_pictures(page, '.srow .sthumb', 1, '씬 찾기를 마친 원본 화면')
    env.seed.worker.finish_clips(media['id'], env.dev)


def editor_panel(env, page, ctx):
    for kind, open_editor in (('longform', bins.open_trailer), ('shorts50', bins.open_shorts)):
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
        check_pictures(page, '.src-panel .scene-tile .thumb', 2, f'{kind}: 씬 클립을 만드는 중인 파일 칸')
        env.seed.worker.finish_clips(media['id'], env.dev)


def clip_pending(env, page, ctx):
    page.set_default_timeout(10000)
    mark = f'{ctx["width"]} {time.time_ns() % 100000}'
    project = env.dev.project(f'클립 대기 {mark}', 'longform', f'클립 대기 시험 {mark}')
    name = f'{time.time_ns() % 100000}_{LONG_FILE}'
    media = env.seed.media(project, name, 'clipping')
    address = f'{env.dev.url}/library?scope={project["category_id"]}'
    page.goto(f'{address}&view=scenes')
    check_pictures(page, '.scene-grid .scene-tile .thumb', 5, '씬 격자')
    page.screenshot(path=str(ctx['out'] / f'clip-pending-grid-{ctx["width"]}.png'))
    page.goto(f'{env.dev.url}/m/{media["id"]}')
    check_pictures(page, '.srow .sthumb', 5, '원본 화면')
    page.goto(address)
    row = f'[aria-label="{name}"]'
    check_pictures(page, f'{row} .scene-tile .thumb', 5, '소스별 줄')
    page.locator(f'{row} .scene-tile .thumb').nth(1).click()
    detail = page.get_by_role('complementary', name='씬')
    check_pictures(page, '.lib-detail .clip-stage', 1, '상세 미리보기')
    check_pictures(page, '.lib-detail .near .scene-tile .thumb', 3, '앞뒤 씬')
    play = detail.get_by_role('button', name='재생', exact=True)
    check(play.is_disabled(), '씬 클립이 없는데 재생 단추가 눌립니다')
    check(page.evaluate(NO_OVERFLOW_JS), '씬 클립을 기다리는 화면에서 문서 가로 넘침이 생깁니다')
    detail.locator('.clip-player').scroll_into_view_if_needed()
    page.screenshot(path=str(ctx['out'] / f'clip-pending-library-{ctx["width"]}.png'))
    env.seed.worker.finish_clips(media['id'], env.dev)
    detail.locator('.clip-stage video').wait_for()
    check(play.is_enabled(), '씬 클립이 끝났는데 재생 단추가 비활성입니다')
    play.click()
    detail.get_by_role('button', name='멈춤', exact=True).wait_for()


def jobs_failed(env, page, ctx):
    page.set_default_timeout(10000)
    project, media, name = seeded(env, ctx)
    page.route('**/api/media/*/jobs', lambda route: route.fulfill(status=500, body='{}'))
    page.goto(f'{env.dev.url}/library?scope={project["category_id"]}')
    row = page.get_by_role('region', name=name)
    row.get_by_text('씬 찾는 중').wait_for()
    check(row.get_by_text('씬이 없어요').count() == 0, '작업 조회가 막히면 라이브러리의 씬 찾는 중이 사라집니다')
    page.goto(f'{env.dev.url}/m/{media["id"]}')
    page.get_by_text('나뉜 씬이 없어요').wait_for()
    check(page.get_by_role('button', name='씬 다시 찾기').count() == 1, '작업 조회가 실패하면 원본 화면의 다시 찾기 단추가 사라집니다')
    env.seed.worker.finish_detect(media['id'], env.dev)
    env.seed.worker.finish_clips(media['id'], env.dev)


STATES = [
    ('detecting-library', library_row, [1440, 360], ()), ('detecting-source', source_screen, [1440, 360], ()),
    ('detecting-panel', editor_panel, [1440], ()), ('detecting-error-17', jobs_failed, [1440], (FAILED_CONSOLE,)),
    ('clip-pending', clip_pending, [1440, 360], ()),
]
