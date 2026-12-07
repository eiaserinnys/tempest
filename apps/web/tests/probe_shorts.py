import re
import time

from probe_media import label_scenes
from probe_support import check, check_radio_keys, json_route
from probe_shorts_seed import AGENT, Shorts

NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
CUT_ROWS_JS = '''() => [...document.querySelectorAll('.cut-row')].map((row) => {
  const name = row.querySelector('.cut-name');
  const line = row.querySelector('.cut-text > .meta');
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const tops = new Set();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top));
  }
  return { name: name.textContent, line: line.textContent, nameCut: name.scrollWidth > name.clientWidth, lines: tops.size, lineCut: line.scrollWidth > line.clientWidth };
})'''
CUE_TIMES_JS = '''() => {
  const labels = [...document.querySelectorAll('.cue-times > .meta')];
  const steppers = [...document.querySelectorAll('.cue-times .stepper')].map((el) => el.getBoundingClientRect());
  const mid = (r) => r.top + r.height / 2;
  return { sameLine: labels.every((label, i) => Math.abs(mid(label.getBoundingClientRect()) - mid(steppers[i])) < 4), left: Math.abs(steppers[0].left - steppers[1].left) };
}'''
CONFLICT = {'error': 'Conflict', 'conflict': [{'op_index': 0, 'target_id': 'c_seed1', 'expected_rev': 1, 'current_rev': 2, 'current': None}]}


def open_shorts(env, page, target):
    page.set_default_timeout(10000)
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.ed.short .vstage:not(.skeleton)').wait_for()


def radio(page, group, name):
    page.get_by_role('radiogroup', name=group).get_by_role('radio', name=name).click()


def wait_server(read, want, what, seconds=8):
    deadline = time.time() + seconds
    while time.time() < deadline:
        value = read()
        if value == want:
            return
        time.sleep(0.1)
    raise AssertionError(f'{what}: 서버 값이 {value!r}로 남아 {want!r}이 되지 않았습니다')


def cut(s, target, cut_id):
    return next((c for c in s.doc(target)['doc']['cuts'] if c['id'] == cut_id), None)


def cue(s, target, cue_id):
    return next((c for cues in s.doc(target)['doc']['texts'].values() for c in cues if c['id'] == cue_id), None)


def opening(env, page, ctx):
    s = Shorts(env)
    trailer = env.dev.project(f'트레일러 진입 {ctx["width"]} {time.time_ns() % 100000}', 'longform', '라이브러리 시험')
    page.set_default_timeout(10000)
    page.goto(f'{env.dev.url}/p/{trailer["id"]}/edit')
    page.locator('.tl-canvas').wait_for()
    check(page.locator('.vstage').count() == 0, '트레일러 편집이 세로 숏츠 화면을 엽니다')
    check(page.get_by_role('navigation', name='편집기').get_by_role('link', name='완성본').count() == 1, '트레일러 편집 머리에 완성본 탭이 없습니다')
    target = s.project(ctx, '숏츠 진입')
    open_shorts(env, page, target)
    check(page.locator('.tl-canvas').count() == 0, '숏츠 편집이 S4 타임라인을 엽니다')
    ratio = page.locator('.vstage').evaluate('el => { const r = el.getBoundingClientRect(); return r.width / r.height; }')
    check(abs(ratio - 9 / 16) < 0.02, f'미리보기가 9:16이 아닙니다({ratio:.3f})')
    tabs = page.get_by_role('radiogroup', name='고칠 것')
    check(tabs.get_by_role('radio', name='배치').get_attribute('aria-checked') == 'true', '처음 오른쪽 탭이 배치가 아닙니다')
    check(page.get_by_role('radiogroup', name='배치').get_by_role('radio').count() == 7, '배치가 7종이 아닙니다')
    check(page.locator('.cut-row').count() == 3, '컷 목록이 문서의 컷 수와 다릅니다')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')


def layout(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '배치')
    open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    held = []
    page.route('**/api/projects/*/batch', lambda route: held.append(route))
    group = page.get_by_role('radiogroup', name='배치')
    group.get_by_role('radio', name='정사각').click()
    page.locator('.cut-row').nth(1).filter(has_text='정사각').wait_for(timeout=500)
    for _ in range(100):
        if held:
            break
        page.wait_for_timeout(20)
    check(held, '배치 바꾸기가 서버로 가지 않았습니다')
    check((cut(s, target, 'c_seed1')['layout'] or {}).get('preset') != 'square', '서버 응답 전에 이미 서버가 바뀌었습니다(시험 전제 깨짐)')
    for route in held:
        route.continue_()
    page.unroute('**/api/projects/*/batch')
    wait_server(lambda: (cut(s, target, 'c_seed1')['layout'] or {}).get('preset'), 'square', '정사각 배치')
    check(page.locator('.cut-row').nth(1).filter(has_text='정사각').count() == 1, '서버 저장 뒤 컷 목록 표시가 정사각이 아닙니다')
    x = page.get_by_role('spinbutton', name='중심 가로')
    x.fill('0.3')
    x.press('Enter')
    wait_server(lambda: cut(s, target, 'c_seed1')['motion']['pos'][0], 0.3, '중심 가로')
    page.locator('.cut-row').nth(1).filter(has_text='0.30').wait_for()
    for row in page.evaluate(CUT_ROWS_JS):
        check(not row['nameCut'], f'컷 이름 {row["name"]!r}이 잘립니다')
        check(row['lines'] == 1 and not row['lineCut'], f'컷 길이 줄 {row["line"]!r}이 한 줄에 들지 않습니다({row["lines"]}줄)')
    check_radio_keys(page, group, '배치')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')


def cues(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '자막')
    open_shorts(env, page, target)
    radio(page, '고칠 것', '자막')
    page.locator('.cue-row', has_text='창문을 열자').click()
    box = page.get_by_role('textbox', name='자막 문구')
    check(box.evaluate('el => el === document.activeElement'), '큐를 고른 뒤 초점이 문구 칸에 없습니다')
    times = page.evaluate(CUE_TIMES_JS)
    check(times['sameLine'], '시작이나 끝 이름표와 시각이 다른 줄에 있습니다')
    check(times['left'] < 1, f'시작과 끝 시각 단추의 왼쪽 선이 {times["left"]:.1f}px 어긋납니다')
    page.get_by_role('button', name='끝 1프레임 뒤').click()
    wait_server(lambda: cue(s, target, 't_cap1')['seq_out'], 91, '큐 끝 시각')
    box.fill('바뀌지 않아야 함')
    box.press('Escape')
    check(box.input_value() == '창문을 열자 눈이 쏟아졌다', 'Esc가 고치던 문구를 되돌리지 않습니다')
    box.fill('창문을 열자 함박눈')
    box.press('Enter')
    wait_server(lambda: cue(s, target, 't_cap1')['text'], '창문을 열자 함박눈', '자막 문구')
    radio(page, '자막 자리', '상단 제목')
    wait_server(lambda: cue(s, target, 't_cap1')['slot'], 'title', '자막 자리')
    check('title' in s.doc(target)['doc']['text_slots'], '상단 제목 자리 모양이 문서에 없습니다')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')


def captions_empty(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '자막 없는 언어')
    open_shorts(env, page, target)
    radio(page, '고칠 것', '자막')
    radio(page, '자막 언어', re.compile('^EN'))
    page.get_by_text('EN 자막이 없어요').wait_for()
    radio(page, '자막 언어', re.compile('^KO'))
    href = page.get_by_role('link', name='SRT 내보내기').get_attribute('href')
    check(href == f'/api/projects/{target["id"]}/texts/KO/srt', f'SRT 내보내기 주소가 다릅니다: {href}')
    radio(page, '자막 언어', re.compile('^EN'))
    srt = '1\n00:00:00,000 --> 00:00:01,800\nWhen the snow falls\n\n2\n00:00:02,000 --> 00:00:03,600\nWalk slowly\n'
    with page.expect_file_chooser() as chooser:
        page.get_by_role('button', name='SRT 가져오기').click()
    chooser.value.set_files(files=[{'name': 'en.srt', 'mimeType': 'application/x-subrip', 'buffer': srt.encode()}])
    page.locator('.cue-row', has_text='Walk slowly').wait_for()
    check(len(s.doc(target)['doc']['texts'].get('EN', [])) == 2, 'SRT 가져오기가 서버 문서에 EN 큐 둘을 넣지 않았습니다')


def music(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '음악')
    s.agent_draft(target)
    open_shorts(env, page, target)
    radio(page, '고칠 것', '음악')
    up = page.get_by_role('button', name='음악 음량 높이기')
    up.click()
    up.click()
    wait_server(lambda: s.doc(target)['doc']['audio']['tracks']['music']['level_db'], 2, '음악 음량')
    check(page.locator('.track-row', has_text='내레이션').get_by_text('1.08×').count() == 1, '내레이션 배속이 보이지 않습니다')


def empty(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '컷 없는 숏츠', cuts=0)
    snow = f'snow_walk_{time.time_ns()}.mp4'
    label_scenes(env.dev, env.seed.media(target, snow))
    open_shorts(env, page, target)
    page.get_by_text('컷이 없어요').wait_for()
    radio(page, '왼쪽 보기', '라이브러리')
    page.locator('.drawer .file-tile', has_text=snow).locator('.thumb').click()
    page.locator('.src-panel .scene-tile', has_text='보스 돌진').first.locator('.thumb').focus()
    page.keyboard.press('Enter')
    page.locator('.short-tl .clip.v').first.wait_for()
    wait_server(lambda: len(s.doc(target)['doc']['cuts']), 1, '라이브러리에서 넣은 컷')


def watch_agent(env, page, ctx, name):
    s = Shorts(env)
    target = s.project(ctx, name)
    open_shorts(env, page, target)
    page.wait_for_timeout(300)
    version = s.agent_draft(target)
    bar = page.get_by_role('region', name='에이전트 초안')
    bar.wait_for()
    return s, target, version, bar


def agent(env, page, ctx):
    s, target, version, bar = watch_agent(env, page, ctx, '에이전트 초안')
    sentence = f'seosoyoung 님이 판 {version}에서 컷 2개, 자막 KO 4줄, 음악 1곡, 내레이션을 넣었어요'
    check(bar.get_by_text(sentence, exact=True).count() == 1, f'에이전트 묶음 요약이 다릅니다: {bar.inner_text()}')
    bar.get_by_role('button', name='바뀐 곳만 보기').click()
    check(page.locator('.cut-row.changed').count() == 2, '바뀐 곳만 보기가 묶음이 넣은 컷 둘만 강조하지 않습니다')
    check(page.locator('.cut-row.quiet').count() == 3, '바뀐 곳만 보기가 그대로인 컷을 흐리게 하지 않습니다')
    radio(page, '왼쪽 보기', re.compile('^바뀐 곳'))
    check(page.locator('.chg-head', has_text='컷 2').count() == 1, '바뀐 곳 탭에 묶음이 넣은 컷 묶음이 없습니다')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')


def agent_undo(env, page, ctx):
    s, target, version, bar = watch_agent(env, page, ctx, '묶음 되돌리기')
    page.locator('.cut-row').first.click()
    radio(page, '배치', '정사각')
    wait_server(lambda: (cut(s, target, 'c_seed0')['layout'] or {}).get('preset'), 'square', '디렉터 고침')
    bar.get_by_text('디렉터가 그 뒤 1번 고침').wait_for()
    bar.get_by_role('button', name=f'판 {version} 묶음 되돌리기').click()
    wait_server(lambda: sorted(c['id'] for c in s.doc(target)['doc']['cuts']), ['c_seed0', 'c_seed1', 'c_seed2'], '에이전트 컷 되돌리기')
    doc = s.doc(target)['doc']
    check(doc['audio']['clips'] == [] and len(doc['texts']['KO']) == 3, f'에이전트 묶음의 음악과 자막이 남았습니다: {doc["audio"]["clips"]}, {len(doc["texts"]["KO"])}')
    check((cut(s, target, 'c_seed0')['layout'] or {}).get('preset') == 'square', '묶음을 되돌리자 디렉터 고침도 사라졌습니다')
    page.get_by_role('region', name='에이전트 초안').wait_for(state='detached')


def agent_cross(env, page, ctx):
    s, target, version, bar = watch_agent(env, page, ctx, '교차 되돌리기')
    radio(page, '고칠 것', '자막')
    page.locator('.cue-row', has_text='에이전트 자막 1').click()
    box = page.get_by_role('textbox', name='자막 문구')
    box.fill('디렉터가 고친 자막')
    box.press('Enter')
    wait_server(lambda: cue(s, target, 't_ag0')['text'], '디렉터가 고친 자막', '디렉터 고침')
    undo = bar.get_by_role('button', name=f'판 {version} 묶음 되돌리기')
    undo.click()
    confirm = page.get_by_role('alertdialog', name='되돌리기 확인')
    confirm.wait_for()
    check(confirm.get_by_text('dev').count() >= 1, '교차 되돌리기 목록에 고친 사람이 없습니다')
    page.keyboard.press('Escape')
    check(confirm.count() == 0, 'Esc로 확인 창이 닫히지 않습니다')
    check(undo.evaluate('el => el === document.activeElement'), '확인 창을 닫은 뒤 초점이 되돌리기 단추로 돌아가지 않습니다')
    check(cue(s, target, 't_ag0') is not None, 'Esc가 되돌리기를 했습니다')
    undo.click()
    confirm.get_by_role('button', name='그래도 되돌리기').click()
    wait_server(lambda: cue(s, target, 't_ag0'), None, '교차 되돌리기')


def held(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '보류')
    open_shorts(env, page, target)
    radio(page, '에이전트 쓰기', '보류')
    page.get_by_text('에이전트 변경은 거절해요').wait_for()
    check(s.doc(target)['hold'] is True, '보류가 서버에 저장되지 않았습니다')
    status = env.dev.status('POST', f'/api/projects/{target["id"]}/batch', {'base_version': s.doc(target)['version'], 'batch_id': f'held-{time.time_ns()}', 'ops': [{'op': 'audio.set_target', 'args': {'lufs': -16}}]}, AGENT)
    check(status == 409, f'보류 중 에이전트 쓰기가 거절되지 않았습니다({status})')


def refused(env, page, ctx, status, body, text):
    s = Shorts(env)
    target = s.project(ctx, '저장 실패')
    open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    page.route('**/api/projects/*/batch', json_route(status, body))
    radio(page, '배치', '정사각')
    page.get_by_text(text).wait_for()
    page.wait_for_function('() => !document.querySelectorAll(".cut-row")[1].textContent.includes("정사각")')
    check((cut(s, target, 'c_seed1')['layout'] or {}).get('preset') != 'square', '거절된 배치가 서버에 들어갔습니다')


def conflict(env, page, ctx):
    refused(env, page, ctx, 409, CONFLICT, '다른 곳에서 먼저 고쳐서 새로 불러왔어요')


def failed(env, page, ctx):
    refused(env, page, ctx, 500, {'error': 'boom'}, '저장하지 못해 되돌렸어요')


def loading(env, page, ctx):
    target = Shorts(env).project(ctx, '불러오기')
    page.route('**/api/projects/*/doc', lambda route: None)
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    page.locator('.ed.short .skeleton').first.wait_for()
    check(page.locator('.ptop').is_visible(), '불러오는 동안 머리가 먼저 서지 않습니다')


def error(env, page, ctx):
    target = Shorts(env).project(ctx, '오류')
    calls = []
    page.route('**/api/projects/*/doc', lambda route: (calls.append(1), route.fulfill(status=500, body='{}'))[1])
    page.goto(f'{env.dev.url}/p/{target["id"]}/edit')
    retry = page.get_by_role('button', name='다시 시도')
    retry.wait_for()
    before = len(calls)
    retry.click()
    page.wait_for_timeout(300)
    check(len(calls) > before and retry.count() == 1, '다시 시도가 문서를 다시 부르지 않습니다')


def resize(env, page, ctx):
    target = Shorts(env).project(ctx, '창 크기')
    open_shorts(env, page, target)
    radio(page, '고칠 것', '자막')
    page.locator('.cue-row', has_text='창문을 열자').click()
    page.get_by_role('textbox', name='자막 문구').fill('쓰다 만 자막')
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(200)
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭에서 가로 넘침이 생깁니다')
    check(page.get_by_role('textbox', name='자막 문구').input_value() == '쓰다 만 자막', '폭을 바꾸자 쓰던 자막이 사라집니다')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(200)
    check(page.evaluate(NO_OVERFLOW_JS), '넓은 폭으로 돌아오자 가로 넘침이 생깁니다')
    check(page.get_by_role('textbox', name='자막 문구').input_value() == '쓰다 만 자막', '넓은 폭으로 돌아오자 쓰던 자막이 사라집니다')


def caption_fade_sec(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '페이드 초')
    sequence = s.doc(target)['doc']['sequence']
    check(sequence['fps'] == {'num': 50, 'den': 1} and sequence['out_fps'] == {'num': 25, 'den': 1}, f'숏츠 50 새 문서가 50/25가 아닙니다: {sequence}')
    open_shorts(env, page, target)
    radio(page, '고칠 것', '자막')
    page.locator('.cue-row', has_text='창문을 열자').click()
    fade = page.get_by_role('button', name=re.compile('^페이드'))

    def anim():
        slot = s.doc(target)['doc']['text_slots'].get('caption') or {}
        return slot.get('anim_in')

    fade.click()
    wait_server(anim, {'type': 'fade', 'dur': 12}, '페이드 켜기(0.24초)')
    check(fade.inner_text().strip() == '페이드 12f', f'페이드 단추 글자가 12f가 아닙니다: {fade.inner_text()}')
    fade.click()
    wait_server(anim, {'type': 'none', 'dur': 0}, '페이드 끄기')
    fade.click()
    wait_server(anim, {'type': 'fade', 'dur': 12}, '페이드 다시 켜기')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')


def edit_rate_stale(env, page, ctx):
    s = Shorts(env)
    target = s.project(ctx, '편집 단위 판')
    page.route('**/api/projects/*/events', lambda route: route.abort())
    open_shorts(env, page, target)
    page.locator('.cut-row').nth(1).click()
    stale = s.doc(target)['version']
    changed = env.dev.call('POST', f'/api/projects/{target["id"]}/edit_rate', {'fps': 60, 'base_version': stale})
    check(changed['changed'] is True and changed['unit_version'] == stale + 1, f'편집 단위 바꾸기 응답이 다릅니다: {changed}')
    sequence = s.doc(target)['doc']['sequence']
    check(sequence['fps'] == {'num': 60, 'den': 1} and sequence['out_fps'] == {'num': 25, 'den': 1}, f'바꾼 뒤 문서의 단위가 다릅니다: {sequence}')
    version = s.doc(target)['version']
    status = env.dev.status('POST', f'/api/projects/{target["id"]}/batch', {'base_version': stale, 'batch_id': f'stale-{time.time_ns()}', 'ops': [{'op': 'audio.set_target', 'args': {'lufs': -16}}]})
    check(status == 409, f'바꾸기 전 판으로 보낸 묶음이 거절되지 않았습니다({status})')
    check(s.doc(target)['version'] == version and s.doc(target)['doc']['audio']['target']['lufs'] == -14, '거절된 묶음이 문서를 바꿨습니다')
    radio(page, '배치', '정사각')
    page.get_by_text('편집 단위가 바뀌어 새로 불러왔어요').wait_for()
    check((cut(s, target, 'c_seed1')['layout'] or {}).get('preset') != 'square', '옛 판으로 보낸 배치가 서버에 들어갔습니다')
    check(s.doc(target)['doc']['sequence']['fps'] == {'num': 60, 'den': 1}, '열려 있던 화면의 저장이 편집 단위를 되돌렸습니다')
    radio(page, '배치', '정사각')
    wait_server(lambda: (cut(s, target, 'c_seed1')['layout'] or {}).get('preset'), 'square', '새로 불러온 뒤 저장')


STATES = [
    ('shorts-open', opening, ()), ('shorts-layout', layout, ()), ('shorts-cues', cues, ()), ('shorts-captions-empty', captions_empty, ()),
    ('shorts-music', music, ()), ('shorts-empty', empty, ()), ('shorts-agent', agent, ()), ('shorts-agent-undo', agent_undo, ()),
    ('shorts-agent-cross', agent_cross, ('dialog',)), ('shorts-held', held, ()), ('shorts-conflict', conflict, ('conflict', 'toast')),
    ('shorts-failed', failed, ('failed', 'toast')), ('caption-fade-sec', caption_fade_sec, ()), ('edit-rate-stale', edit_rate_stale, ('conflict', 'toast')), ('shorts-loading', loading, ()), ('shorts-error', error, ('failed',)),
]
