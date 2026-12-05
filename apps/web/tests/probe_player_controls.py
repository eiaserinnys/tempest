from screen_scenario_playback import make_project, open_project, ready
from probe_support import check


def controls_project(env, kind):
    target, media, fps = make_project(env, kind)
    if not hasattr(env, 'controls_projects'):
        env.controls_projects = set()
    if kind not in env.controls_projects:
        sound = [env.seed.media(target, f'합성 소리 {i}.wav', 'music', (env.seed.fixtures / 'theme.wav').read_bytes()) for i in range(2)]
        ops = [{'op': 'audio.set_track', 'args': {'track': f'A{i}', 'kind': 'music', 'level_db': 0}} for i in range(2)]
        ops += [{'op': 'audio.add_clip', 'args': {'id': f'a{i}', 'track': f'A{i}', 'media': sound[i]['id'], 'seq_in': 0, 'seq_out': fps * (2 if i == 0 else 4)}} for i in range(2)]
        ops += [{'op': 'audio.mute_range', 'args': {'track': 'A1', 'from': fps, 'to': fps * 2}}]
        version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
        env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': 'controls-audio', 'ops': ops})
        env.controls_projects.add(kind)
    return target, fps


def audio_tracks(env, page, ctx, kind):
    target, fps = controls_project(env, kind)
    page.add_init_script('''(() => { window.audioGains = new Map();
      const create = AudioContext.prototype.createMediaElementSource;
      AudioContext.prototype.createMediaElementSource = function(el) {
        const source = create.call(this, el); const connect = source.connect;
        source.connect = function(node) { window.audioGains.set(el, node); return connect.call(this, node); };
        return source;
      };
    })()''')
    open_project(env, page, target)
    ready(page)
    page.get_by_role('button', name='재생').click()
    page.wait_for_function('''() => [...document.querySelectorAll('.pv-stage audio')].filter(a => !a.paused).length === 2''', timeout=10000)
    page.wait_for_function('''fps => +document.querySelector('.pv-stage').dataset.frame >= fps * 1.2''', arg=fps)
    check(page.evaluate('''() => [...document.querySelectorAll('.pv-stage audio')].some(a => !a.paused && window.audioGains.get(a)?.gain.value === 0)'''), '무음 구간의 gain이 0이 아닙니다')
    page.wait_for_function('''fps => +document.querySelector('.pv-stage').dataset.frame >= fps * 2.2''', arg=fps)
    check(page.evaluate('''() => [...document.querySelectorAll('.pv-stage audio')].filter(a => !a.paused).length === 1'''), '클립 종료 뒤 소리가 멈추지 않았습니다')


def ruler_drag(env, page, ctx, kind):
    target, _ = controls_project(env, kind)
    open_project(env, page, target)
    ready(page)
    ruler = page.locator('.tl-ruler' if kind == 'trailer' else '.stl .lane.ruler')
    box = ruler.bounding_box()
    y = box['y'] + box['height'] / 2
    page.mouse.move(box['x'] + 10, y)
    page.mouse.down()
    page.mouse.move(box['x'] + min(box['width'] * 0.3, 200), y, steps=5)
    frame = int(page.locator('.pv-stage').get_attribute('data-frame'))
    check(frame > 5, f'{kind}: 끄는 중 재생 위치가 움직이지 않았습니다({frame})')
    page.mouse.up()


def fullscreen(env, page, ctx, kind):
    target, _ = controls_project(env, kind)
    open_project(env, page, target)
    ready(page)
    button = page.get_by_role('button', name='전체 화면')
    button.click()
    page.wait_for_function('() => !!document.fullscreenElement')
    check(page.evaluate('() => !!document.fullscreenElement'), '미리보기 감싸개가 전체 화면이 아닙니다')
    page.keyboard.press('Escape')
    page.wait_for_function('() => !document.fullscreenElement')
    check(button.evaluate('el => el === document.activeElement'), '전체 화면 종료 뒤 단추에 초점이 없습니다')


def centered(env, page, ctx):
    target, _ = controls_project(env, 'trailer')
    open_project(env, page, target)
    ready(page)
    delta = page.evaluate('''() => { const s = document.querySelector('.pv-stage').getBoundingClientRect();
      const buttons = [...document.querySelectorAll('.pv .transport button')].map(b => b.getBoundingClientRect());
      return Math.abs((s.left + s.right - buttons[0].left - buttons[buttons.length - 1].right) / 2); }''')
    check(delta <= 1, f'재생 단추 묶음의 가운데 차이 {delta}px')


def fullscreen_layout(env, page, ctx, kind, fallback, width, height):
    if fallback:
        page.add_init_script('Element.prototype.requestFullscreen = undefined')
    page.set_viewport_size({'width': width, 'height': height})
    target, _ = controls_project(env, kind)
    open_project(env, page, target)
    ready(page)
    button = page.locator('.preview-fullscreen')
    button.scroll_into_view_if_needed()
    before = page.locator('.vstage').bounding_box() if kind == 'ssy_shorts' else None
    enter_path = button.locator('path').first.get_attribute('d')
    button.click()
    if fallback:
        page.wait_for_selector('.preview-fullscreen-fallback')
    else:
        page.wait_for_function('() => !!document.fullscreenElement')
    page.wait_for_timeout(200)
    if kind == 'ssy_shorts':
        stage = page.locator('.vstage').bounding_box()
        wrap = page.locator('.vstage-wrap').bounding_box()
        transport = page.locator('.mon .transport').bounding_box()
        print(f'{width}x{height} {"고정" if fallback else "브라우저"}: 틀 {stage["width"]:.1f}x{stage["height"]:.1f}, 가운데 {stage["x"] + stage["width"] / 2:.1f}, 감싸개 가운데 {wrap["x"] + wrap["width"] / 2:.1f}')
        check(abs(stage['width'] - stage['height'] * 9 / 16) <= 1,
              f'{width}x{height}: 전체 화면 틀이 9:16이 아닙니다({stage["width"]:.1f}x{stage["height"]:.1f})')
        check(abs(stage['x'] + stage['width'] / 2 - wrap['x'] - wrap['width'] / 2) <= 1,
              f'{width}x{height}: 전체 화면 틀이 가운데가 아닙니다')
        check(transport['y'] >= 0 and transport['y'] + transport['height'] <= height,
              f'{width}x{height}: 재생 조작이 화면 밖입니다')
    exit_path = button.locator('path').first.get_attribute('d')
    check(exit_path != enter_path, f'{kind}: 전체 화면 종료 아이콘이 진입 아이콘과 같습니다')
    page.screenshot(path=str(ctx['out'] / f'{ctx["name"]}-fullscreen.png'))
    page.keyboard.press('Escape')
    if fallback:
        page.wait_for_selector('.preview-fullscreen-fallback', state='detached')
    else:
        page.wait_for_function('() => !document.fullscreenElement')
    page.wait_for_function('path => document.querySelector(".preview-fullscreen path")?.getAttribute("d") === path', arg=enter_path)
    check(button.locator('path').first.get_attribute('d') == enter_path, f'{kind}: 종료 후 진입 아이콘이 돌아오지 않았습니다')
    if before:
        after = page.locator('.vstage').bounding_box()
        check(abs(before['width'] - after['width']) <= 1 and abs(before['height'] - after['height']) <= 1,
              f'{width}x{height}: 일반 화면 틀 크기가 바뀌었습니다')
