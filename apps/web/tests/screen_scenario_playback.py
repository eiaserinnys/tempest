import io
import sys
import time
from collections import Counter
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_library as library
from probe_media import Seed
from probe_support import ServerProcess, allow_tile_overlays, check


DEFER_VIDEO_SRC = '''(() => {
    const proto = HTMLMediaElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, 'src');
    const play = proto.play;
    const pending = new WeakMap();
    const started = new WeakSet();
    Object.defineProperty(proto, 'src', {
        ...src,
        set(url) {
            if (this instanceof HTMLVideoElement) window.videoSrcSets = (window.videoSrcSets || 0) + 1;
            if (this instanceof HTMLVideoElement && !started.has(this)) pending.set(this, url);
            else src.set.call(this, url);
        },
    });
    proto.play = function () {
        started.add(this);
        if (pending.has(this)) {
            const time = this.currentTime;
            src.set.call(this, pending.get(this));
            this.currentTime = time;
            pending.delete(this);
        }
        return play.call(this);
    };
})()'''


def make_project(env, kind, count=2, seconds=2):
    if not hasattr(env, 'playback_projects'):
        env.playback_projects = {}
    if (kind, count) in env.playback_projects:
        return env.playback_projects[kind, count]
    target = env.dev.project(f'재생 검증 {kind} {time.time_ns()}', kind, '재생 검증')
    media = [env.seed.media(target, f'컷 {i}.mp4', 'no-scenes') for i in range(count)]
    fps = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['sequence']['fps']
    one = round(fps['num'] / fps['den'])
    ops = [{'op': 'cut.add', 'args': {'id': f'c{i}', 'media': m['id'], 'src_in_t': {'num': 0, 'den': 1},
           'src_out_t': {'num': seconds, 'den': 1}, 'seq_in': i * seconds * one}} for i, m in enumerate(media)]
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': 'seed', 'ops': ops})
    env.playback_projects[kind, count] = (target, media, one)
    return env.playback_projects[kind, count]


def open_project(env, page, target):
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.pv-stage').wait_for()


def still_project(env):
    if hasattr(env, 'still_project'):
        return env.still_project
    target = env.dev.project(f'그림 재생 검증 {time.time_ns()}', 'longform', '재생 검증')
    image = io.BytesIO()
    Image.new('RGB', (320, 180), (40, 90, 160)).save(image, format='PNG')
    next_image = io.BytesIO()
    Image.new('RGB', (320, 180), (160, 90, 40)).save(next_image, format='JPEG')
    media = [env.seed.media(target, '영상.mp4', 'no-scenes'), env.seed.media(target, '그림.png', data=image.getvalue()),
             env.seed.media(target, '다음 그림.jpg', data=next_image.getvalue())]
    fps = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['sequence']['fps']
    one = round(fps['num'] / fps['den'])
    ops = [{'op': 'cut.add', 'args': {'id': f'c{i}', 'media': m['id'], 'src_in_t': {'num': 0, 'den': 1},
            'src_out_t': {'num': 2, 'den': 1}, 'seq_in': i * 2 * one}} for i, m in enumerate(media)]
    music = env.seed.media(target, '음악.wav', 'music', (env.seed.fixtures / 'theme.wav').read_bytes())
    ops.append({'op': 'audio.add_clip', 'args': {'id': 'a_music', 'track': 'music', 'media': music['id'], 'seq_in': 0, 'seq_out': 6 * one}})
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': 'still-seed', 'ops': ops})
    env.still_project = (target, media, one)
    return env.still_project


def still_preload(env, page, ctx):
    target, media, _ = still_project(env)
    url = env.dev.call('GET', f'/api/media/{media[1]["id"]}')['url']
    held = hold_media(page, url)
    page.add_init_script('''(() => { window.previewImageRequests = []; const NativeImage = window.Image;
      const created = new WeakSet(); const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      window.Image = function(...args) { const image = new NativeImage(...args); created.add(image); return image; };
      window.Image.prototype = NativeImage.prototype;
      Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(url) {
        if (created.has(this) || this.closest('.pv-stage')) window.previewImageRequests.push(url);
        src.set.call(this, url);
      }});
    })()''')
    open_project(env, page, target)
    ready(page)
    page.wait_for_timeout(1000)
    requests = page.evaluate('() => window.previewImageRequests')
    check(any(parse_qs(urlsplit(request).query).get('key') == parse_qs(urlsplit(url).query).get('key') for request in requests),
          '정지 중 미리보기의 다음 그림 요청이 경계 전에 나가지 않았습니다')
    for route in held:
        route.continue_()


def still_slow(env, page, ctx):
    target, media, fps = still_project(env)
    url = env.dev.call('GET', f'/api/media/{media[1]["id"]}')['url']
    held = hold_media(page, url)
    page.add_init_script('''(() => { window.decodedImages = new WeakSet(); const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function() { return decode.call(this).then(() => { window.decodedImages.add(this); }); };
    })()''')
    open_project(env, page, target)
    ready(page)
    page.evaluate('''() => { window.badStillFrames = []; window.sampleStill = true; const sample = () => {
      const stage = document.querySelector('.pv-stage');
      const image = [...stage.querySelectorAll('.pv-still')].find(el => getComputedStyle(el).visibility === 'visible');
      const video = stage.querySelector('.pv-video.on');
      if (!(image && image.complete && image.naturalWidth > 0 && window.decodedImages.has(image)) && !(video && video.readyState >= 2 && !video.seeking))
        window.badStillFrames.push(stage.dataset.frame);
      if (window.sampleStill) requestAnimationFrame(sample);
    }; requestAnimationFrame(sample); }''')
    page.get_by_role('button', name='재생').click()
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.item === "c1"', timeout=8000)
    page.wait_for_timeout(450)
    check(page.get_by_text('불러오는 중', exact=True).is_visible(), '300ms 뒤 불러오는 중 표시가 없습니다')
    page.wait_for_timeout(1050)
    page.screenshot(path=str(ctx['out'] / f'still-loading-{ctx["width"]}.png'))
    bad = page.evaluate('() => window.badStillFrames')
    check(not bad, f'그림 대기 중 빈 바탕이 보였습니다: {bad[:10]}')
    frame = int(page.locator('.pv-stage').get_attribute('data-frame'))
    check(frame <= 2 * fps, f'그림 대기 중 컷 시작을 지나갔습니다: {frame}')
    check(page.locator('.pv-stage audio').evaluate_all('audios => audios.length > 0 && audios.every(audio => audio.paused)'), '그림 대기 중 음악이 멈추지 않았습니다')
    check(held, '그림 응답을 붙잡지 못했습니다')
    for route in held:
        route.continue_()
    page.wait_for_function('''boundary => { const stage = document.querySelector('.pv-stage');
      const image = [...stage.querySelectorAll('.pv-still')].find(el => getComputedStyle(el).visibility === 'visible');
      return image && image.complete && image.naturalWidth > 0 && +stage.dataset.frame > boundary;
    }''', arg=2 * fps, timeout=10000)
    bad = page.evaluate('() => { window.sampleStill = false; return window.badStillFrames; }')
    check(not bad, f'그림 전환 중 빈 바탕이 보였습니다: {bad[:10]}')
    check(page.locator('.pv-stage audio').evaluate_all('audios => audios.some(audio => !audio.paused)'), '그림 준비 뒤 음악이 재개되지 않았습니다')
    page.screenshot(path=str(ctx['out'] / f'still-ready-{ctx["width"]}.png'))
    next_url = env.dev.call('GET', f'/api/media/{media[2]["id"]}')['url']
    next_key = parse_qs(urlsplit(next_url).query)['key'][0]
    page.wait_for_function('''key => { const image = document.querySelector('.pv-still.on');
      return image && window.decodedImages.has(image) && new URL(image.currentSrc).searchParams.get('key') === key;
    }''', arg=next_key, timeout=8000)


def still_failure(env, page, ctx):
    target, media, _ = still_project(env)
    url = env.dev.call('GET', f'/api/media/{media[1]["id"]}')['url']
    key = parse_qs(urlsplit(url).query)['key'][0]
    calls, details = [], []
    def fail(route):
        if parse_qs(urlsplit(route.request.url).query).get('key', [None])[0] == key:
            calls.append(1)
            route.fulfill(status=403, body='expired')
        else:
            route.continue_()
    page.route(f'**{urlsplit(url).path}**', fail)
    page.on('response', lambda response: details.append(response.url) if urlsplit(response.url).path == f'/api/media/{media[1]["id"]}' else None)
    open_project(env, page, target)
    ready(page)
    page.get_by_role('button', name='재생').click()
    page.get_by_text('이 컷을 불러오지 못했어요').wait_for(timeout=15000)
    check(len(details) == 1 and len(calls) >= 2, f'그림 상세 재조회 횟수 오류: 상세 {len(details)}, 요청 {len(calls)}')
    check(page.get_by_role('button', name='다시 시도').is_visible(), '그림 오류에 다시 시도가 없습니다')
    page.unroute(f'**{urlsplit(url).path}**', fail)
    page.get_by_role('button', name='다시 시도').click()
    page.locator('.pv-still.on').wait_for(timeout=10000)
    check(page.get_by_role('button', name='멈춤').evaluate('el => el === document.activeElement'), '그림 재시도 뒤 재생 단추에 초점이 없습니다')


def ready(page):
    page.wait_for_function('() => { const v = document.querySelector(".pv-video.on"); return v && v.readyState >= 2 && !v.seeking; }', timeout=15000)


def hold_media(page, url):
    key = parse_qs(urlsplit(url).query)['key'][0]
    held = []
    def hold(route):
        if parse_qs(urlsplit(route.request.url).query).get('key', [None])[0] == key:
            held.append(route)
        else:
            route.continue_()
    page.route(f'**{urlsplit(url).path}**', hold)
    return held


def feedback_contrast(page, label):
    text = page.get_by_text(label, exact=True)
    rect = text.evaluate('''el => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect();
      return {x: b.x, y: b.y, width: b.width, height: b.height}; }''')
    pixels = list(Image.open(io.BytesIO(page.screenshot(clip=rect))).convert('RGB').getdata())
    background = Counter(pixels).most_common(1)[0][0]
    shape = text.evaluate('el => { const s = getComputedStyle(el); return {pad: parseFloat(s.paddingLeft), radius: parseFloat(s.borderTopLeftRadius), bg: s.backgroundColor}; }')
    check(shape['pad'] > 0 and shape['radius'] > 0, f'{label}: 안내가 기존 배지 모양이 아닙니다 {shape}')
    expected_rgb = tuple(int(v) for v in shape['bg'][shape['bg'].index('(') + 1:-1].split(',')[:3])
    check(background == expected_rgb, f'{label}: 글자 뒤 화면 화소 {background}, 불투명 표면 {expected_rgb}')
    def luminance(pixel):
        channels = [v / 255 for v in pixel]
        linear = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in channels]
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    contrast = (max(map(luminance, pixels)) + 0.05) / (luminance(background) + 0.05)
    check(contrast >= 4.5, f'{label}: 화면 화소 대비 {contrast:.2f}:1')
    stage = page.locator('.pv-stage').bounding_box()
    badge = text.bounding_box()
    check(badge['x'] >= stage['x'] and badge['x'] + badge['width'] <= stage['x'] + stage['width'],
          f'{label}: 배지가 영상 틀에서 잘립니다')
    print(f'{label} {page.viewport_size["width"]}: 대비 {contrast:.2f}:1, 패딩 {shape["pad"]}px, 곡률 {shape["radius"]}px')


def pause(env, page, ctx, kind, how):
    target, _, _ = make_project(env, kind)
    open_project(env, page, target)
    ready(page)
    page.get_by_role('button', name='재생').click()
    page.wait_for_function('() => { const v = document.querySelector(".pv-video.on"); return v && !v.paused && v.currentTime > .25; }')
    if how == 'space':
        page.locator('.pv-stage').click(position={'x': 5, 'y': 5})
        page.keyboard.press('Space')
    elif how == 'tap':
        page.get_by_role('button', name='멈춤').tap()
    else:
        page.get_by_role('button', name='멈춤').click()
    before = page.locator('.pv-video.on').evaluate('v => ({time: v.currentTime, paused: v.paused})')
    page.wait_for_timeout(600)
    after = page.locator('.pv-video.on').evaluate('v => ({time: v.currentTime, paused: v.paused})')
    check(after['paused'] and abs(after['time'] - before['time']) < 0.04, f'정지 뒤 영상이 계속 흐릅니다: {before} → {after}')
    if how == 'tap':
        page.screenshot(path=str(ctx['out'] / f'phone-paused-{kind}.png'))


def thumbnail(env, page, ctx, kind):
    target, _, _ = make_project(env, kind)
    open_project(env, page, target)
    selector = '.cut-row img' if kind == 'shorts50' else '.clip.cut img'
    page.wait_for_function('(s) => { const i = document.querySelector(s); return i && i.complete && i.naturalWidth > 0; }', arg=selector, timeout=10000)
    page.screenshot(path=str(ctx['out'] / f'thumbnail-{kind}-{ctx["width"]}.png'))


def slow(env, page, ctx):
    target, media, fps = make_project(env, 'shorts50')
    url = env.dev.call('GET', f'/api/media/{media[1]["id"]}')['views']['proxy_url']
    held = hold_media(page, url)
    open_project(env, page, target)
    ready(page)
    page.evaluate('''() => { window.badFrames = []; window.sampleFrames = true; const sample = () => {
      const v = document.querySelector('.pv-video.on');
      if (v && (v.readyState < 2 || v.seeking)) window.badFrames.push([v.readyState, v.seeking]);
      if (window.sampleFrames) requestAnimationFrame(sample);
    }; requestAnimationFrame(sample); }''')
    page.get_by_role('button', name='재생').click()
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.item === "c1"', timeout=8000)
    page.get_by_text('불러오는 중', exact=True).wait_for(timeout=3000)
    page.wait_for_timeout(1500)
    feedback_contrast(page, '불러오는 중')
    state = page.locator('.pv-stage').evaluate('el => ({item: el.dataset.item, video: (() => { const v = el.querySelector("video.on"); return v && {ready: v.readyState, seeking: v.seeking}; })()})')
    check(state['video'] and state['video']['ready'] >= 2 and not state['video']['seeking'], f'준비 안 된 영상이 표시됩니다: {state}')
    frame = page.locator('.pv-stage').get_attribute('data-frame')
    check(frame is not None and int(frame) <= 2 * fps + 2, f'불러오는 동안 컷 시작을 지나갔습니다: {frame}')
    page.screenshot(path=str(ctx['out'] / f'slow-loading-{ctx["width"]}.png'))
    check(held, '두 번째 컷 응답을 붙잡지 못했습니다')
    for route in held:
        route.continue_()
    ready(page)
    page.wait_for_function('() => document.querySelector(".pv-stage").dataset.item === "c1" && !document.querySelector(".pv-loading")', timeout=10000)
    bad = page.evaluate('() => { window.sampleFrames = false; return window.badFrames; }')
    check(not bad, f'준비 전 영상이 보였습니다: {bad}')


def paused_seek(env, page, ctx):
    target, media, _ = make_project(env, 'shorts50')
    url = env.dev.call('GET', f'/api/media/{media[1]["id"]}')['views']['proxy_url']
    held = hold_media(page, url)
    open_project(env, page, target)
    ready(page)
    previous = page.locator('.pv-video.on').evaluate('v => v.currentSrc')
    page.locator('.cut-row').nth(1).click()
    page.get_by_text('불러오는 중', exact=True).wait_for()
    check(page.locator('.pv-video.on').evaluate('v => v.currentSrc') == previous, '정지 중 이동에서 이전 화면이 사라졌습니다')
    check(held, '이동한 컷 응답을 붙잡지 못했습니다')
    for route in held:
        route.continue_()
    page.wait_for_function('(old) => { const v = document.querySelector(".pv-video.on"); return v && v.currentSrc !== old && v.readyState >= 2 && !v.seeking && v.paused; }', arg=previous)


def deferred_video(env, page, ctx, playing):
    target, media, fps = make_project(env, 'shorts50')
    url = env.dev.call('GET', f'/api/media/{media[1]["id"]}')['views']['proxy_url']
    key = parse_qs(urlsplit(url).query)['key'][0]
    page.add_init_script(DEFER_VIDEO_SRC)
    open_project(env, page, target)
    if playing:
        page.get_by_role('button', name='재생').tap()
        page.wait_for_function('''({key, boundary}) => {
          const stage = document.querySelector('.pv-stage');
          const video = stage.querySelector('video.on');
          return stage.dataset.item === 'c1' && +stage.dataset.frame > boundary && video &&
            !video.paused && new URL(video.currentSrc).searchParams.get('key') === key;
        }''', arg={'key': key, 'boundary': 2 * fps}, timeout=5000)
        page.get_by_text('불러오는 중', exact=True).wait_for(state='hidden', timeout=3000)
        page.screenshot(path=str(ctx['out'] / 'deferred-playing.png'))
        page.get_by_role('button', name='멈춤').tap()
    else:
        page.locator('.cut-row').nth(1).click()
        page.wait_for_function('''key => {
          const video = document.querySelector('.pv-video.on');
          return video && video.paused && video.readyState >= 2 && !video.seeking &&
            new URL(video.currentSrc).searchParams.get('key') === key;
        }''', arg=key, timeout=3000)


def quick_seek(env, page, ctx):
    target, media, _ = make_project(env, 'shorts50')
    url = env.dev.call('GET', f'/api/media/{media[1]["id"]}')['views']['proxy_url']
    held = hold_media(page, url)
    open_project(env, page, target)
    ready(page)
    page.locator('.cut-row').nth(1).click()
    page.wait_for_timeout(150)
    check(held, '짧게 기다릴 컷 요청이 없습니다')
    check(page.locator('.pv-loading').count() == 0, '짧은 대기에 불러오는 중 표시가 떴습니다')
    check(page.locator('.vstage .knob').is_visible(), '짧은 대기에 중심 조절점이 숨었습니다')
    page.screenshot(path=str(ctx['out'] / 'quick-seek-1440.png'))
    for route in held:
        route.continue_()
    page.wait_for_function('() => { const v = document.querySelector(".pv-video.on"); return document.querySelector(".pv-stage").dataset.item === "c1" && v && v.readyState >= 2 && !v.seeking; }')


def paused_slip(env, page, ctx):
    target = env.dev.project(f'한 프레임 슬립 {time.time_ns()}', 'longform', '재생 검증')
    media = env.seed.media(target, '슬립.mp4', 'no-scenes')
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    op = {'op': 'cut.add', 'args': {'id': 'c_slip', 'media': media['id'], 'src_in_t': {'num': 3, 'den': 100},
          'src_out_t': {'num': 203, 'den': 100}, 'seq_in': 0}}
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': 'slip-seed', 'ops': [op]})
    open_project(env, page, target)
    ready(page)
    page.locator('.clip.cut .clip-body').first.click()
    before = page.locator('.pv-video.on').evaluate('v => v.currentTime')
    page.keyboard.press('Period')
    page.wait_for_function('() => document.querySelector(".insp-src") !== null')
    page.wait_for_timeout(1000)
    ready(page)
    after = page.locator('.pv-video.on').evaluate('v => v.currentTime')
    proxy_frame = 1 / 25
    check(abs((after - before) - proxy_frame) <= proxy_frame / 2,
          f'정지 중 1프레임 슬립이 영상에 반영되지 않았습니다: {before:.4f} → {after:.4f}, 프록시 프레임 {proxy_frame:.4f}')
    page.screenshot(path=str(ctx['out'] / 'paused-slip-1440.png'))


def failure(env, page, ctx, permanent):
    if permanent:
        still_failure(env, page, ctx)
    target, media, _ = make_project(env, 'shorts50')
    url = env.dev.call('GET', f'/api/media/{media[0]["id"]}')['views']['proxy_url']
    key = parse_qs(urlsplit(url).query)['key'][0]
    calls = []
    details = []
    def fail(route):
        if parse_qs(urlsplit(route.request.url).query).get('key', [None])[0] != key:
            route.continue_()
            return
        calls.append(1)
        if permanent or not details:
            route.fulfill(status=403, body='expired')
        else:
            route.continue_()
    page.route(f'**{urlsplit(url).path}**', fail)
    page.on('response', lambda response: details.append(response.url) if urlsplit(response.url).path == f'/api/media/{media[0]["id"]}' else None)
    open_project(env, page, target)
    if permanent:
        page.get_by_text('이 컷을 불러오지 못했어요').wait_for(timeout=15000)
        feedback_contrast(page, '이 컷을 불러오지 못했어요')
        check(page.get_by_role('button', name='다시 시도').is_visible(), '오류에 다시 시도가 없습니다')
        page.screenshot(path=str(ctx['out'] / f'failed-preview-{ctx["width"]}.png'))
        page.get_by_role('button', name='재생').click()
        page.wait_for_function('() => document.querySelector(".pv-stage").dataset.item === "c1"', timeout=8000)
        ready(page)
        page.locator('.cut-row').first.click()
        page.get_by_text('이 컷을 불러오지 못했어요').wait_for()
        page.unroute(f'**{urlsplit(url).path}**', fail)
        page.get_by_role('button', name='다시 시도').click()
        page.get_by_text('이 컷을 불러오지 못했어요').wait_for(state='detached')
        page.wait_for_function('(key) => { const v = document.querySelector(".pv-video.on"); return v && new URL(v.currentSrc).searchParams.get("key") === key && v.readyState >= 2 && !v.seeking; }', arg=key)
        check(page.get_by_role('button', name='재생').evaluate('el => el === document.activeElement'), '다시 시도 뒤 재생 단추에 초점이 없습니다')
    else:
        ready(page)
        page.get_by_role('button', name='재생').click()
        page.wait_for_function('() => { const v = document.querySelector(".pv-video.on"); return v && !v.paused && v.currentTime > .2; }')
        check(len(calls) >= 2 and len(details) >= 1, f'주소를 갱신하지 않았습니다: 요청 {len(calls)}, 상세 {len(details)}')


def rewind_kept(env, page, ctx):
    target, _, _ = make_project(env, 'shorts50', count=10, seconds=1)
    page.add_init_script(DEFER_VIDEO_SRC)
    open_project(env, page, target)
    arrive = lambda item: page.wait_for_function('item => document.querySelector(".pv-stage").dataset.item === item', arg=item, timeout=20000)
    page.get_by_role('button', name='재생').click()
    arrive('c4')
    page.get_by_role('button', name='멈춤').click()
    page.wait_for_timeout(1000)
    page.evaluate('''() => { window.videoSrcSets = 0; window.sawLoading = false; new MutationObserver(() => {
      if (document.querySelector('.pv-loading')) window.sawLoading = true; }).observe(document.body, {childList: true, subtree: true}); }''')
    page.locator('.cut-row').nth(3).click()
    arrive('c3')
    ready(page)
    page.screenshot(path=str(ctx['out'] / 'rewind-kept-1440.png'))
    page.get_by_role('button', name='재생').click()
    arrive('c5')
    seen = page.evaluate('() => ({sets: window.videoSrcSets, loading: window.sawLoading})')
    check(seen == {'sets': 0, 'loading': False}, f'직전 컷으로 되감은 뒤 다시 읽었습니다: {seen}')


def focus_and_tab(env, page, ctx, tab):
    target, _, _ = make_project(env, 'shorts50')
    open_project(env, page, target)
    ready(page)
    button = page.get_by_role('button', name='재생')
    button.click()
    if tab:
        page.keyboard.press('Tab')
        check(page.evaluate('() => document.activeElement !== document.body && document.activeElement.getClientRects().length > 0'), 'Tab 초점이 보이지 않습니다')
    else:
        check(page.get_by_role('button', name='멈춤').evaluate('el => el === document.activeElement'), '누른 뒤 재생 단추에 초점이 없습니다')


def resize(env, page, ctx):
    target, _, _ = make_project(env, 'shorts50')
    open_project(env, page, target)
    ready(page)
    page.set_viewport_size({'width': 360, 'height': 900})
    page.wait_for_timeout(300)
    check(page.evaluate('() => document.documentElement.scrollWidth <= innerWidth'), '360 폭에서 가로 넘침이 있습니다')
    check(page.locator('.pv-stage').is_visible(), '폭을 바꾼 뒤 미리보기가 사라졌습니다')
    page.set_viewport_size({'width': 1440, 'height': 900})
    check(page.locator('.pv-stage').is_visible(), '넓힌 뒤 미리보기가 사라졌습니다')


def scenario(probe):
    allow_tile_overlays(probe)
    from probe_player_controls import audio_tracks, centered, fullscreen, fullscreen_layout, ruler_drag
    from probe_preview_layers import OPERATIONS as LAYER_OPERATIONS, STATES as LAYER_STATES

    server = ServerProcess()
    google = ServerProcess('google', server)
    probe.servers.extend([google, server])
    env = library.Env(server, google, Seed(server, google), probe.servers)
    probe.context_options(locale='ko-KR', reduced_motion='reduce', has_touch=True)
    for kind in ('longform', 'shorts50'):
        probe.state(f'controls-audio-{kind}', lambda page, ctx, kind=kind: audio_tracks(env, page, ctx, kind), widths=[1440], themes=['dark'])
        probe.state(f'controls-drag-{kind}', lambda page, ctx, kind=kind: ruler_drag(env, page, ctx, kind), widths=[1440], themes=['dark'])
        probe.state(f'controls-fullscreen-{kind}', lambda page, ctx, kind=kind: fullscreen(env, page, ctx, kind), widths=[1440], themes=['dark'])
    probe.state('controls-centered', lambda page, ctx: centered(env, page, ctx), widths=[1440], themes=['dark'])
    for width, height in ((1440, 1000), (834, 1194), (390, 1000), (844, 390)):
        for fallback in (False, True):
            mode = 'fallback' if fallback else 'native'
            probe.state(f'fullscreen-layout-{width}-{mode}',
                        lambda page, ctx, width=width, height=height, fallback=fallback: fullscreen_layout(env, page, ctx, 'shorts50', fallback, width, height),
                        widths=[width], themes=['dark'])
    for kind in ('longform', 'shorts50'):
        for fallback in (False, True):
            mode = 'fallback' if fallback else 'native'
            probe.state(f'fullscreen-icon-{kind}-{mode}',
                        lambda page, ctx, kind=kind, fallback=fallback: fullscreen_layout(env, page, ctx, kind, fallback, 1440, 1000),
                        widths=[1440], themes=['dark'])
    for kind in ('shorts50', 'longform'):
        for how, width in (('button', 1440), ('space', 1440), ('tap', 390)):
            probe.state(f'pause-{kind}-{how}', lambda page, ctx, kind=kind, how=how: pause(env, page, ctx, kind, how), widths=[width], themes=['dark'])
        probe.state(f'thumbnail-{kind}', lambda page, ctx, kind=kind: thumbnail(env, page, ctx, kind), widths=[1440], themes=['dark'])
    for name, fn in LAYER_STATES:
        probe.state(name, lambda page, ctx, fn=fn: fn(env, page, ctx), widths=[1440], themes=['dark'])
    for name, fn, width, allow in LAYER_OPERATIONS:
        probe.state(name, lambda page, ctx, fn=fn: fn(env, page, ctx), widths=[width], themes=['dark'], allow=allow)
    probe.state('slow', lambda page, ctx: slow(env, page, ctx), widths=[1440, 390, 360], themes=['dark'])
    probe.state('still-slow', lambda page, ctx: still_slow(env, page, ctx), widths=[1440, 390], themes=['dark'])
    probe.state('still-preload', lambda page, ctx: still_preload(env, page, ctx), widths=[1440], themes=['dark'])
    probe.state('paused-seek', lambda page, ctx: paused_seek(env, page, ctx), widths=[1440], themes=['dark'])
    probe.state('rewind-kept', lambda page, ctx: rewind_kept(env, page, ctx), widths=[1440], themes=['dark'])
    probe.state('quick-seek', lambda page, ctx: quick_seek(env, page, ctx), widths=[1440], themes=['dark'])
    probe.state('paused-slip', lambda page, ctx: paused_slip(env, page, ctx), widths=[1440], themes=['dark'])
    failed = ({'rule': 'console-error', 'selector': 'console', 'why': '만료 주소의 403을 시험에서 의도적으로 반환'},)
    probe.state('expired', lambda page, ctx: failure(env, page, ctx, False), widths=[1440], themes=['dark'], allow=failed)
    probe.state('error-17', lambda page, ctx: failure(env, page, ctx, True), widths=[1440, 390, 360], themes=['dark'], allow=failed)
    probe.state('deferred-playing', lambda page, ctx: deferred_video(env, page, ctx, True), widths=[390], themes=['dark'])
    probe.state('deferred-paused', lambda page, ctx: deferred_video(env, page, ctx, False), widths=[390], themes=['dark'])
    probe.state('focus-14', lambda page, ctx: focus_and_tab(env, page, ctx, False), widths=[1440], themes=['dark'])
    probe.state('tab-15', lambda page, ctx: focus_and_tab(env, page, ctx, True), widths=[1440], themes=['dark'])
    probe.state('narrow-16', lambda page, ctx: thumbnail(env, page, ctx, 'shorts50'), widths=[360], themes=['dark'])
    probe.state('resize-18', lambda page, ctx: resize(env, page, ctx), widths=[1440], themes=['dark'])
