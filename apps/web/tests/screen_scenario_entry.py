import re
import sys
import time
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_library as library
from probe_editor import open_editor
from probe_media import Seed
from probe_support import ServerProcess, allow_tile_overlays, check


DRAWN_JS = '''(count) => { const cuts = [...document.querySelectorAll('.clip.cut')]; const right = document.querySelector('.tl')?.getBoundingClientRect().right;
  return cuts.length === count && cuts.filter((cut) => cut.getBoundingClientRect().left < right).every((cut) => cut.querySelector('img'))
    && [...document.querySelectorAll('.clip.cut img')].every((image) => image.complete && image.naturalWidth > 0); }'''
PICTURES_JS = 'images => images.map(image => image.getAttribute("src"))'


def make_project(env, count):
    if not hasattr(env, 'entry_projects'):
        env.entry_projects = {}
    if count in env.entry_projects:
        return env.entry_projects[count]
    target = env.dev.project(f'진입 검증 {count} {time.time_ns()}', 'longform', '진입 검증')
    ops = []
    for index in range(count):
        scened = index % 2 == 1
        media = env.seed.media(target, f'소스 {index}.mp4', 'ready' if scened else 'detecting')
        if scened:
            scene = env.dev.call('GET', f'/api/media/{media["id"]}/scenes')[0]
            ops.append({'op': 'cut.add_from_scene', 'args': {'id': f'c{index}', 'scene_id': scene['id'], 'seq_in': index * 600}})
        else:
            ops.append({'op': 'cut.add', 'args': {'id': f'c{index}', 'media': media['id'], 'src_in_t': {'num': 4, 'den': 1},
                        'src_out_t': {'num': 6, 'den': 1}, 'seq_in': index * 600}})
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'entry-{count}', 'ops': ops})
    env.entry_projects[count] = target
    return target


def drawn(page, count, timeout=15000):
    page.wait_for_function(DRAWN_JS, arg=count, timeout=timeout)


def entry_requests(env, page, count):
    target = make_project(env, count)
    seen = []
    listen = lambda request: seen.append((request.method, urlsplit(request.url).path)) if urlsplit(request.url).path.startswith('/api/') else None
    page.on('request', listen)
    open_editor(env, page, target)
    drawn(page, count)
    page.wait_for_timeout(2000)
    page.remove_listener('request', listen)
    return Counter((method, re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}', ':id', path)) for method, path in seen)


def requests(env, page, ctx):
    few = entry_requests(env, page, 2)
    many = entry_requests(env, page, 12)
    details = few[('GET', '/api/media/:id')] + many[('GET', '/api/media/:id')]
    check(details == 0, f'편집기 진입에서 미디어 상세를 따로 받습니다: {details}회')
    check(few == many, f'진입 요청 수가 소스 수에 따라 다릅니다: 2개 {sum(few.values())}, 12개 {sum(many.values())}, 차이 {dict(many - few)} {dict(few - many)}')


def reentry(env, page, ctx):
    target = make_project(env, 12)
    open_editor(env, page, target)
    drawn(page, 12)
    page.wait_for_timeout(1000)
    before = page.locator('.clip.cut img').evaluate_all(PICTURES_JS)
    page.get_by_role('navigation', name='화면').get_by_role('link', name='프로젝트').click()
    page.locator('.tl-canvas').wait_for(state='detached')
    held = []
    page.route('**/api/**', lambda route: held.append((time.monotonic(), route)))
    page.go_back()
    drawn(page, 12, timeout=1000)
    check(page.locator('.clip.cut img').evaluate_all(PICTURES_JS) == before, '다시 들어온 타임라인의 컷 그림이 나가기 전과 다릅니다')
    page.wait_for_timeout(max(0, 3000 - (time.monotonic() - held[0][0]) * 1000) if held else 3000)
    check(any(urlsplit(route.request.url).path == '/api/media/details' for _, route in held), '다시 들어온 뒤 상세를 새로 맞추는 일괄 조회가 없습니다')
    for _, route in list(held):
        route.continue_()
    page.unroute('**/api/**')
    page.wait_for_timeout(1000)
    drawn(page, 12)


def scenario(probe):
    allow_tile_overlays(probe)
    server = ServerProcess()
    google = ServerProcess('google', server)
    probe.servers.extend([google, server])
    env = library.Env(server, google, Seed(server, google), probe.servers)
    probe.context_options(locale='ko-KR', reduced_motion='reduce')
    probe.state('entry-requests', lambda page, ctx: requests(env, page, ctx), widths=[1440], themes=['dark'])
    probe.state('entry-return', lambda page, ctx: reentry(env, page, ctx), widths=[1440], themes=['dark'])
