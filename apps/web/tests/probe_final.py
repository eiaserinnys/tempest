import re

from probe_support import check, check_inside_window
from probe_shorts import open_shorts, wait_server
from probe_shorts_seed import Shorts, claim_for, fail_render, finish_render, heartbeat, render_fixture

NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
SETTINGS = '렌더 설정'
RENDER_POST = '**/api/projects/*/render'
DOC = '**/api/projects/*/doc'
IS_ACTIVE_JS = 'el => el === document.activeElement'
CLIPPED_JS = '''(el) => [el, ...el.querySelectorAll('*')].filter((node) => { const b = node.getBoundingClientRect(); const row = el.getBoundingClientRect();
  const set = node.closest('.orow-set'); const seen = set ? Math.max(b.left, set.getBoundingClientRect().left + parseFloat(getComputedStyle(set).clipPath.split(' ')[3])) : b.left;
  return b.width > 0 && (seen < row.left - 0.5 || b.right > row.right + 0.5 || (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== 'visible' && getComputedStyle(node).textOverflow !== 'ellipsis')); }).map((node) => node.className + ' ' + node.textContent)'''


LINES_JS = '''(set) => { const items = [...set.children].filter((node) => !node.classList.contains('sep'));
  const seps = [...set.children].filter((node) => node.classList.contains('sep') && getComputedStyle(node).display !== 'none');
  const top = (node) => Math.round(node.getBoundingClientRect().top);
  const apart = seps.filter((sep) => { const next = sep.nextElementSibling; return Math.abs(sep.getBoundingClientRect().top + sep.getBoundingClientRect().height / 2 - next.getBoundingClientRect().top - next.getBoundingClientRect().height / 2) > next.getBoundingClientRect().height / 2; }).map((sep) => sep.nextElementSibling.textContent);
  const title = set.previousElementSibling.getBoundingClientRect().left;
  const lines = [...new Set(items.map(top))];
  const offLine = lines.map((line) => { const head = items.find((node) => top(node) === line); const range = document.createRange(); range.selectNodeContents(head); return range.getBoundingClientRect().left - title; }).filter((gap) => Math.abs(gap) > 1);
  const clip = /inset\\(\\S+ \\S+ \\S+ ([\\d.]+)px\\)/.exec(getComputedStyle(set).clipPath);
  const dotted = items.some((node) => getComputedStyle(node, '::before').content !== 'none');
  const headDots = dotted && (!clip || Math.abs(set.getBoundingClientRect().left + Number(clip[1]) - title) > 1);
  return { lines: lines.length, apart, offLine, headDots, text: set.innerText.replace(/\\s+/g, ' ') }; }'''
HIDDEN_OPTIONS_JS = '''(list) => { const box = list.getBoundingClientRect(); return [...list.querySelectorAll('[role=option]')].filter((option) => { const b = option.getBoundingClientRect(); return b.top < box.top - 0.5 || b.bottom > box.bottom + 0.5; }).map((option) => option.innerText); }'''
WINDOWS = ((1440, 1000), (1280, 720), (360, 740))


def renders(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/renders')['renders']


def start(s, target, langs):
    s.batch(target, [{'op': 'output.upsert', 'args': {'name': lang, 'lang': lang, 'preset': 'final'}} for lang in langs])
    return s.dev.call('POST', f'/api/projects/{target["id"]}/render', {'outputs': langs})['jobs']


def dialog_of(page):
    dialog = page.get_by_role('dialog', name=SETTINGS)
    dialog.get_by_role('button', name='렌더', exact=True).wait_for()
    return dialog


def confirm(page):
    dialog_of(page).get_by_role('button', name='렌더', exact=True).click()


def field(dialog, label):
    return dialog.get_by_role('button', name=re.compile(f'^{label} '))


def values(dialog):
    return [field(dialog, label).get_attribute('aria-label') for label in ('해상도', '프레임레이트', '최대 비트레이트')]


def choose(page, dialog, label, option):
    field(dialog, label).click()
    listbox = dialog.get_by_role('listbox', name=label)
    listbox.wait_for()
    check_inside_window(page, listbox, f'{label} 목록')
    listbox.get_by_role('option', name=re.compile(f'^{re.escape(option)}')).click()
    check(field(dialog, label).evaluate(IS_ACTIVE_JS), f'{label}을 고른 뒤 초점이 고르기 단추에 없습니다')


def check_fits(page, locator, what):
    check_inside_window(page, locator, what)
    check(page.evaluate(NO_OVERFLOW_JS), f'{what}: 가로 넘침이 생깁니다')
    check(locator.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), f'{what}: 안에서 가로로 넘칩니다')


def shot(page, ctx, name):
    page.screenshot(path=str(ctx['out'] / f'{name}-{ctx["width"]}-{ctx["theme"]}.png'))


def open_final(env, page, target):
    page.set_default_timeout(10000)
    page.goto(f'{env.dev.url}/p/{target["id"]}/final')
    page.locator('.final').wait_for()


def render(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '확정하고 렌더')
    s.agent_draft(target)
    open_shorts(env, page, target)
    page.get_by_role('region', name='에이전트 초안').get_by_role('button', name='확정하고 렌더').click()
    page.wait_for_url(f'**/p/{target["id"]}/final')
    check(len(renders(env, target)) == 0, '설정 창을 거치지 않고 렌더가 걸렸습니다')
    confirm(page)
    wait_server(lambda: len(renders(env, target)), 1, '렌더 작업')
    job = claim_for(env.google, target['id'])
    heartbeat(env.google, job, 0.4)
    row = page.locator('.orow', has_text='KO')
    row.get_by_text('40%').wait_for()
    check(row.locator('.badge', has_text='렌더 중').count() == 1, '렌더 중 표시가 없습니다')
    finish_render(env.google, job, render_fixture(env.dev.temp))
    row.locator('.badge', has_text='완료').wait_for()
    loud = page.locator('.mrow', has_text='음량')
    loud.get_by_text('-14.1 LUFS').wait_for()
    check(loud.locator('.badge', has_text='맞음').count() == 1, '목표에 맞는 음량에 맞음 표시가 없습니다')
    check(page.locator('.mrow', has_text='피크').locator('.badge', has_text='맞음').count() == 1, '피크 맞음 표시가 없습니다')
    check(page.get_by_role('link', name='받기').get_attribute('href'), '받기 링크가 없습니다')
    page.wait_for_function('() => { const v = document.querySelector(".final-video"); return v && v.readyState >= 1; }')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')


def mixed(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '지난 판과 실패')
    s.batch(target, [{'op': 'text.add', 'args': {'id': 't_en', 'lang': 'EN', 'seq_in': 10, 'seq_out': 45, 'text': 'The snow fell', 'slot': 'caption'}}])
    fixture = render_fixture(env.dev.temp)
    for _ in start(s, target, ['KO', 'EN']):
        finish_render(env.google, claim_for(env.google, target['id']), fixture)
    s.batch(target, [{'op': 'audio.set_target', 'args': {'lufs': -14}}])
    for _ in start(s, target, ['KO', 'EN']):
        job = claim_for(env.google, target['id'])
        if job['args']['output']['name'] == 'KO':
            finish_render(env.google, job, fixture, lufs=-11.2, peak=-0.4)
        else:
            fail_render(env.google, job, 'ffmpeg가 세그먼트 3에서 멈췄어요')
    open_final(env, page, target)
    ko = page.locator('.olist.current .orow', has_text='KO')
    ko.locator('.badge', has_text='완료').wait_for()
    en = page.locator('.olist.current .orow', has_text='EN')
    check(en.locator('.badge', has_text='실패').count() == 1, 'EN 실패 표시가 없습니다')
    check(en.get_by_text('ffmpeg가 세그먼트 3에서 멈췄어요').count() == 1, '실패 문구가 없습니다')
    check(page.locator('.olist.past .orow').count() == 2, '지난 판 둘이 보이지 않습니다')
    loud = page.locator('.mrow', has_text='음량')
    loud.get_by_text('-11.2 LUFS').wait_for()
    check(loud.locator('.badge', has_text='어긋남').count() == 1, '목표와 다른 음량에 어긋남 표시가 없습니다')
    en.click()
    page.get_by_role('button', name='다시 렌더').wait_for()
    page.locator('.olist.current .orow', has_text='KO').click()


def failed_pick(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '실패만 다시')
    fixture = render_fixture(env.dev.temp)
    for _ in start(s, target, ['KO', 'EN']):
        job = claim_for(env.google, target['id'])
        if job['args']['output']['name'] == 'KO':
            finish_render(env.google, job, fixture)
        else:
            fail_render(env.google, job, 'ffmpeg가 세그먼트 3에서 멈췄어요')
    open_final(env, page, target)
    page.locator('.olist.current .orow', has_text='EN').click()
    measures = page.get_by_role('complementary', name='측정치')
    check(measures.get_by_text('렌더가 끝나면').count() == 0, '실패한 렌더의 측정치 칸에 렌더가 끝나면 문구가 뜹니다')
    before = {r['job_id'] for r in renders(env, target)}
    page.get_by_role('button', name='다시 렌더').click()
    confirm(page)
    wait_server(lambda: len(renders(env, target)), 3, '다시 렌더 작업')
    page.wait_for_timeout(500)
    fresh = [r['output'] for r in renders(env, target) if r['job_id'] not in before]
    check(fresh == ['EN'], f'다시 렌더가 고른 EN만이 아니라 {fresh}을 다시 겁니다')
    page.locator('.olist.past .orow', has_text='EN').click()
    check(measures.get_by_text('렌더가 끝나면').count() == 0, '실패한 렌더의 측정치 칸에 렌더가 끝나면 문구가 뜹니다')


def none(env, page, ctx):
    target = Shorts(env).project(ctx, '렌더 없음')
    open_final(env, page, target)
    page.get_by_text('아직 렌더한 적이 없어요').wait_for()
    link = page.locator('.final').get_by_role('link', name='렌더')
    check(link.count() == 1, '렌더 없음 안내에 렌더 단추가 없습니다')
    link.click()
    dialog_of(page)
    page.keyboard.press('Escape')
    page.get_by_role('dialog').wait_for(state='detached')


def error(env, page, ctx):
    target = Shorts(env).project(ctx, '렌더 목록 오류')
    calls = []
    page.route('**/api/projects/*/renders', lambda route: (calls.append(1), route.fulfill(status=500, body='{}'))[1])
    page.set_default_timeout(10000)
    page.goto(f'{env.dev.url}/p/{target["id"]}/final')
    retry = page.get_by_role('button', name='다시 시도')
    retry.wait_for()
    before = len(calls)
    retry.click()
    page.wait_for_timeout(300)
    check(len(calls) > before and retry.count() == 1, '다시 시도가 렌더 목록을 다시 부르지 않습니다')


def loading(env, page, ctx):
    target = Shorts(env).project(ctx, '렌더 목록 불러오기')
    page.route('**/api/projects/*/renders', lambda route: None)
    page.set_default_timeout(10000)
    page.goto(f'{env.dev.url}/p/{target["id"]}/final')
    page.locator('.final .skeleton').first.wait_for()
    check(page.locator('.ptop').is_visible(), '불러오는 동안 머리가 먼저 서지 않습니다')


def settings_open(env, page, ctx):
    target = Shorts(env).project(ctx, '렌더 설정 열기')
    open_final(env, page, target)
    empty = page.locator('.final').get_by_role('link', name='렌더')
    empty.click()
    dialog = dialog_of(page)
    check(values(dialog) == ['해상도 1080p 1080×1920', '프레임레이트 25', '최대 비트레이트 18 Mbps'], f'설정 창 기본값이 {values(dialog)}입니다')
    check(field(dialog, '해상도').evaluate(IS_ACTIVE_JS), '설정 창을 열었는데 첫 초점이 해상도가 아닙니다')
    stops = [field(dialog, '프레임레이트'), field(dialog, '최대 비트레이트'), dialog.get_by_role('button', name='취소'), dialog.get_by_role('button', name='렌더', exact=True)]
    for stop in stops:
        page.keyboard.press('Tab')
        check(stop.evaluate(IS_ACTIVE_JS), f'Tab 순서가 읽는 순서와 다릅니다: {stop}')
    for label, expected in (('해상도', ['2160p', '1440p', '1080p', '720p', '540p']), ('프레임레이트', ['50', '25']), ('최대 비트레이트', ['40 Mbps', '18 Mbps', '10 Mbps', '6 Mbps', '3 Mbps'])):
        field(dialog, label).click()
        listbox = dialog.get_by_role('listbox', name=label)
        listbox.wait_for()
        check_inside_window(page, listbox, f'{label} 목록')
        names = [option.locator('.grow').inner_text() for option in listbox.get_by_role('option').all()]
        check(names == expected, f'{label} 목록이 {names}입니다')
        if label == '해상도':
            shot(page, ctx, 'final-settings-list')
        page.keyboard.press('Escape')
        listbox.wait_for(state='detached')
        check(dialog.is_visible() and field(dialog, label).evaluate(IS_ACTIVE_JS), f'{label} 목록의 Esc가 창까지 닫거나 초점을 잃습니다')
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')
    check(empty.evaluate(IS_ACTIVE_JS), 'Esc로 닫은 뒤 초점이 연 링크로 돌아가지 않았습니다')
    header = page.locator('.ptop .render-link')
    header.click()
    dialog_of(page).get_by_role('button', name='취소').click()
    page.get_by_role('dialog').wait_for(state='detached')
    check(header.evaluate(IS_ACTIVE_JS), '취소한 뒤 초점이 머리 줄 렌더로 돌아가지 않았습니다')
    page.wait_for_timeout(300)
    check(renders(env, target) == [], 'Esc나 취소로 닫았는데 렌더 작업이 생겼습니다')
    header.click()
    check_fits(page, dialog_of(page), f'설정 창 {ctx["width"]}')


def settings_render(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '값 바꿔 렌더')
    open_final(env, page, target)
    page.locator('.ptop .render-link').click()
    dialog = dialog_of(page)
    choose(page, dialog, '해상도', '720p')
    choose(page, dialog, '프레임레이트', '50')
    choose(page, dialog, '최대 비트레이트', '6 Mbps')
    held = []
    page.route(RENDER_POST, lambda route: held.append(route))
    confirm(page)
    page.get_by_role('dialog').wait_for(state='detached')
    pending = page.locator('.olist.current .orow.pending')
    pending.wait_for()
    check(page.locator('.ptop .render-link').evaluate(IS_ACTIVE_JS), '렌더를 건 뒤 초점이 사라졌습니다')
    text = pending.locator('.orow-set').inner_text()
    check(all(part in text for part in ('720p', '50 fps', '최대 6 Mbps')), f'거는 중 행의 설정이 {text!r}입니다')
    check(pending.locator('.badge', has_text='거는 중').count() == 1, '거는 중 표시가 없습니다')
    shot(page, ctx, 'final-settings-pending')
    wait_server(lambda: len(held), 1, '렌더 요청')
    held[0].continue_()
    pending.wait_for(state='detached')
    row = page.locator('.olist.current .orow', has_text='KO')
    check(row.count() == 1, '응답 뒤 같은 출력 행이 겹쳐 보입니다')
    job = claim_for(env.google, target['id'])
    output = job['args']['output']
    check((output['w'], output['h'], output['fps'], output['max_bitrate_kbps']) == (720, 1280, {'num': 50, 'den': 1}, 6000), f'워커가 받은 출력 설정이 {output}입니다')
    finish_render(env.google, job, render_fixture(env.dev.temp))
    row.locator('.badge', has_text='완료').wait_for()
    check(all(part in row.inner_text() for part in ('720p', '50 fps', '최대 6 Mbps')), f'완료 행에 설정이 없습니다: {row.inner_text()!r}')
    page.locator('.mrow', has_text='파일').get_by_text('평균 129.3 Mbps').wait_for()
    clipped = row.evaluate(CLIPPED_JS)
    check(not clipped and page.evaluate(NO_OVERFLOW_JS), f'설정이 적힌 행이 넘칩니다: {clipped}')


def settings_failed_start(env, page, ctx):
    target = Shorts(env).project(ctx, '렌더 시작 실패')
    open_final(env, page, target)
    sent = []

    def answer(route):
        sent.append(route.request.post_data_json)
        if len(sent) == 1:
            route.fulfill(status=500, content_type='application/json', body='{}')
        else:
            route.continue_()

    page.route(RENDER_POST, answer)
    page.locator('.ptop .render-link').click()
    dialog = dialog_of(page)
    choose(page, dialog, '해상도', '540p')
    choose(page, dialog, '최대 비트레이트', '3 Mbps')
    confirm(page)
    page.get_by_text('렌더를 걸지 못했어요').wait_for()
    check(page.locator('.orow.pending').count() == 0, '실패했는데 거는 중 행이 남았습니다')
    shot(page, ctx, 'final-settings-failed')
    with page.expect_response(lambda response: response.url.endswith('/render') and response.status == 200):
        page.get_by_role('button', name='다시 시도').click()
    wait_server(lambda: len(renders(env, target)), 1, '다시 시도한 렌더 작업')
    page.get_by_role('button', name='다시 시도').wait_for(state='detached')
    check(page.get_by_role('dialog').count() == 0, '다시 시도가 설정 창을 다시 엽니다')
    check(len(sent) == 2 and sent[0] == sent[1], f'다시 시도가 같은 요청이 아닙니다: {sent}')
    output = claim_for(env.google, target['id'])['args']['output']
    check((output['w'], output['h'], output['max_bitrate_kbps']) == (540, 960, 3000), f'다시 시도한 작업의 설정이 {output}입니다')


def settings_long_resize(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '긴 설정')
    chosen = {'short_side': 4320, 'fps': {'num': 120000, 'den': 1001}, 'max_bitrate_kbps': 99999}
    s.batch(target, [{'op': 'output.upsert', 'args': {'name': 'KO', 'lang': 'KO', 'preset': 'final'}}])
    env.dev.call('POST', f'/api/projects/{target["id"]}/render', {'outputs': ['KO'], 'settings': chosen})
    first = claim_for(env.google, target['id'])
    fail_render(env.google, first, 'ffmpeg가 세그먼트 3에서 멈췄어요')
    open_final(env, page, target)
    row = page.locator('.olist.current .orow')
    row.locator('.orow-set').wait_for()
    clipped = row.evaluate(CLIPPED_JS)
    check(not clipped and page.evaluate(NO_OVERFLOW_JS), f'긴 설정 글이 행을 넘칩니다: {clipped}')
    shot(page, ctx, 'final-settings-long-row')
    again = page.get_by_role('button', name='다시 렌더')
    again.click()
    dialog = dialog_of(page)
    recorded = ['해상도 4320p 4320×7680', '프레임레이트 119.88', '최대 비트레이트 99.999 Mbps']
    check(values(dialog) == recorded, f'다시 렌더 창이 기록된 설정이 아닙니다: {values(dialog)}')
    for width in (360, 1440, ctx['width']):
        field(dialog, '해상도').click()
        dialog.get_by_role('listbox').wait_for()
        page.set_viewport_size({'width': width, 'height': 1000 if width != 360 else 740})
        page.wait_for_timeout(200)
        if dialog.get_by_role('listbox').count():
            check_inside_window(page, dialog.get_by_role('listbox'), f'폭 {width}의 목록')
            page.keyboard.press('Escape')
        check_fits(page, dialog, f'폭 {width}의 설정 창')
        check(values(dialog) == recorded, f'폭을 바꾸자 고른 값이 바뀌었습니다: {values(dialog)}')
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')
    check(again.evaluate(IS_ACTIVE_JS), '닫은 뒤 초점이 다시 렌더로 돌아가지 않았습니다')
    again.click()
    confirm(page)
    output = claim_for(env.google, target['id'])['args']['output']
    check(output == first['args']['output'], f'다시 렌더를 그대로 걸었는데 설정이 다릅니다: {output}')
    page.locator('.olist.past .orow .orow-set').wait_for()


def check_lines(row, what, count=None):
    found = row.locator('.orow-set').evaluate(LINES_JS)
    check(count is None or found['lines'] == count, f'{what}: 설정 줄이 {found["lines"]}줄입니다 ({found["text"]})')
    check(not found['apart'] and not found['headDots'], f'{what}: 구분점이 다음 항목과 다른 줄이거나 줄 머리에 남습니다 {found}')
    check(not found['offLine'], f'{what}: 설정 줄의 글이 제목 줄과 다른 선에서 시작합니다 {found}')
    return found


def settings_rows(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '행 설정 줄')
    start(s, target, ['KO', 'EN'])
    finish_render(env.google, claim_for(env.google, target['id']), render_fixture(env.dev.temp))
    fail_render(env.google, claim_for(env.google, target['id']), 'ffmpeg가 세그먼트 3에서 멈췄어요')
    env.dev.call('POST', f'/api/projects/{target["id"]}/render', {'outputs': ['KO'], 'settings': {'short_side': 2160, 'max_bitrate_kbps': 40000}})
    heartbeat(env.google, claim_for(env.google, target['id']), 0.3)
    open_final(env, page, target)
    rows = page.locator('.orow:has(.orow-set)')
    page.locator('.orow .badge', has_text='렌더 중').wait_for()
    for at, row in enumerate(rows.all()):
        check_lines(row, f'폭 {ctx["width"]}의 {at}번 행', 1)
    shot(page, ctx, 'final-settings-rows-wide')
    if ctx['width'] < 1200:
        return
    page.locator('.final').evaluate("el => el.style.setProperty('--split-left', '300px')")
    page.wait_for_timeout(200)
    wrapped = [check_lines(row, f'칸 300의 {at}번 행') for at, row in enumerate(rows.all())]
    check(any(found['lines'] > 1 for found in wrapped), f'칸 300에서 꺾인 줄이 없어 꺾임을 보지 못했습니다: {wrapped}')
    shot(page, ctx, 'final-settings-rows-narrow')


def settings_lists(env, page, ctx):
    target = Shorts(env).project(ctx, '목록 전부 보기')
    open_final(env, page, target)
    page.locator('.ptop .render-link').click()
    dialog = dialog_of(page)
    for width, height in WINDOWS:
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(200)
        placed = dialog.bounding_box()
        off = (placed['x'] + placed['width'] / 2 - width / 2, placed['y'] + placed['height'] / 2 - height / 2)
        check(max(map(abs, off)) <= 2, f'{width}x{height}의 설정 창이 화면 가운데에서 가로 {off[0]:.1f}, 세로 {off[1]:.1f} 벗어났습니다')
        for label in ('해상도', '프레임레이트', '최대 비트레이트'):
            button = field(dialog, label)
            button.click()
            listbox = dialog.get_by_role('listbox', name=label)
            listbox.wait_for()
            what = f'{width}x{height}의 {label} 목록'
            hidden = listbox.evaluate(HIDDEN_OPTIONS_JS)
            check(not hidden, f'{what}에서 가려진 항목: {hidden}')
            box, under = listbox.bounding_box(), button.bounding_box()
            check(box['y'] >= placed['y'], f'{what} 위 끝 {box["y"]}이 창 위 끝 {placed["y"]}보다 위입니다')
            check(0 <= box['y'] - under['y'] - under['height'] <= 8, f'{what}이 단추 바로 아래가 아닙니다: {box} / {under}')
            check_inside_window(page, listbox, what)
            check(dialog.bounding_box() == placed, f'{what}을 열자 창이 움직였습니다')
            if label == '해상도':
                shot(page, ctx, f'final-settings-list-{height}')
            page.keyboard.press('Escape')
            listbox.wait_for(state='detached')
            check(button.evaluate(IS_ACTIVE_JS), f'{what}을 닫은 뒤 초점이 단추에 없습니다')
    page.set_viewport_size({'width': ctx['width'], 'height': 360})
    page.wait_for_timeout(200)
    field(dialog, '해상도').click()
    listbox = dialog.get_by_role('listbox', name='해상도')
    listbox.wait_for()
    check_inside_window(page, listbox, '낮은 화면의 해상도 목록')
    check(listbox.evaluate("el => el.scrollHeight > el.clientHeight && (el.hasAttribute('data-up') || el.hasAttribute('data-down'))"), '낮은 화면에서 가려진 항목을 흐림으로 알리지 않습니다')
    shot(page, ctx, 'final-settings-list-short')
    page.keyboard.press('Escape')
    listbox.wait_for(state='detached')


def settings_doc_error(env, page, ctx):
    target = Shorts(env).project(ctx, '설정 불러오기 실패')
    held = []
    page.route(DOC, lambda route: held.append(route))
    page.set_default_timeout(10000)
    page.goto(f'{env.dev.url}/p/{target["id"]}/final?render=1')
    dialog = page.get_by_role('dialog', name=SETTINGS)
    dialog.locator('.set-bone').first.wait_for()
    check(dialog.locator('.set-row').count() == 3 and dialog.get_by_role('button', name='렌더', exact=True).count() == 0, '불러오는 동안 창의 틀이 서지 않습니다')
    shot(page, ctx, 'final-settings-loading')
    wait_server(lambda: len(held), 1, '문서 요청')
    for route in held:
        route.fulfill(status=500, content_type='application/json', body='{}')
    dialog.get_by_text('프로젝트 설정을 불러오지 못했어요').wait_for()
    check_fits(page, dialog, '불러오기 실패 창')
    shot(page, ctx, 'final-settings-doc-failed')
    page.unroute(DOC)
    dialog.get_by_role('button', name='다시 시도').click()
    dialog_of(page)
    check(field(dialog, '해상도').evaluate(IS_ACTIVE_JS), '다시 불러온 뒤 초점이 해상도에 없습니다')
    check(renders(env, target) == [], '창을 열기만 했는데 렌더가 걸렸습니다')


SETTINGS_STATES = [
    ('final-settings-open', settings_open, ('modal',)), ('final-settings-render', settings_render, ()), ('final-settings-failed-start', settings_failed_start, ('failed',)),
    ('final-settings-long', settings_long_resize, ()), ('final-settings-rows', settings_rows, ()), ('final-settings-lists', settings_lists, ('modal',)), ('final-settings-doc-error', settings_doc_error, ('failed', 'modal')),
]

STATES = [
    ('final-render', render, ()), ('final-mixed', mixed, ()), ('final-failed-pick', failed_pick, ()), ('final-none', none, ()), ('final-error', error, ('failed',)), ('final-loading', loading, ()),
]
