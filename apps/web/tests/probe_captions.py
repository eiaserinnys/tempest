import re
import time

from probe_shorts import open_shorts, radio, wait_server
from probe_shorts_seed import Shorts
from probe_support import check, json_route
from probe_text import FPS, MEASURE_JS, dark_still, open_text, seek

TOLERANCE = 2.5
LONG = '눈이 그치지 않아서 소영이는 목도리를 두 번 감고 아주 오래 걸어서 언덕 너머 가로등이 켜질 때까지 돌아오지 않았다'
CUES = {'KO': [(30, 150, '첫 눈이 내리던 밤'), (180, 330, '창문을 열었다'), (360, 480, LONG)],
        'EN': [(30, 150, 'The first snow fell'), (240, 420, 'She opened the window')]}
SRT = '1\n00:00:00,500 --> 00:00:02,000\nSnow keeps falling\n\n2\n00:00:02,500 --> 00:00:04,000\nWalk slowly\n'
WORKER = {'actor': 'invite:probe', 'role': 'worker', 'inviteId': 'probe'}
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
CUT_OFF_JS = '''(root) => [...document.querySelectorAll(root)].flatMap((el) => [el, ...el.querySelectorAll("*")])
  .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== "ellipsis" && !["TEXTAREA", "INPUT"].includes(el.tagName))
  .map((el) => `${el.className}:${el.textContent.slice(0, 20)}`)'''
LANE_JS = '''(lang) => { const lane = document.querySelector(`.tl-lane.t[data-lang="${lang}"]`); const origin = lane.getBoundingClientRect().left;
  return [...lane.querySelectorAll(".clip.cue")].map((el) => { const r = el.getBoundingClientRect(); return {id: el.dataset.cue, left: r.left - origin, width: r.width, top: r.top, bottom: r.bottom}; }); }'''


def trailer(env, ctx, name, cues=CUES):
    target = env.dev.project(f'자막 편집 {name} {ctx["width"]} {time.time_ns() % 100000}', 'trailer', '글자 검증')
    still = env.seed.media(target, f'배경_{time.time_ns()}.png', data=dark_still())
    ops = [{'op': 'cut.add', 'args': {'id': 'c_back', 'media': still['id'], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 12, 'den': 1}, 'seq_in': 0}}]
    if cues:
        ops.append({'op': 'slot.update', 'args': {'name': 'caption', 'style': {'size': 90, 'pos': [1280, 1300], 'anchor': 'bottom', 'max_width': 2400}}})
    for lang, rows in cues.items():
        ops += [{'op': 'text.add', 'args': {'id': f't_{lang}{i}', 'lang': lang, 'slot': 'caption', 'seq_in': start, 'seq_out': end, 'text': text}}
                for i, (start, end, text) in enumerate(rows)]
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'captions-{time.time_ns()}', 'ops': ops})
    return target


def doc_of(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']


def texts_of(env, target, lang):
    return sorted(doc_of(env, target)['texts'].get(lang, []), key=lambda cue: cue['seq_in'])


def found(env, target, cue_id):
    return next((c for rows in doc_of(env, target)['texts'].values() for c in rows if c['id'] == cue_id), None)


def shot(page, ctx, name):
    page.screenshot(path=str(ctx['out'] / f'{name}-{ctx["width"]}.png'))


def start(env, page, ctx, name, cues=CUES):
    target = trailer(env, ctx, name, cues)
    page.set_default_timeout(10000)
    open_text(env, page, target)
    shot(page, ctx, f'{name}-opened')
    return target


def panel(page):
    return page.get_by_role('complementary', name='자막')


def toggle(page):
    return page.get_by_role('button', name='자막', exact=True)


def timeline_cue(page, cue_id):
    return page.locator(f'.tl-lane.t .clip.cue[data-cue="{cue_id}"]')


def box(page):
    return panel(page).get_by_role('textbox', name='자막 문구')


def add_button(page):
    return panel(page).get_by_role('button', name='자막 더하기')


def import_srt(page, scope, body, name='en.srt'):
    with page.expect_file_chooser() as chooser:
        scope.get_by_role('button', name='SRT 가져오기').click()
    chooser.value.set_files(files=[{'name': name, 'mimeType': 'application/x-subrip', 'buffer': body.encode()}])


def batches(page):
    seen = []
    page.on('request', lambda request: seen.append(request.post_data_json) if request.method == 'POST' and request.url.endswith('/batch') else None)
    return seen


def check_lanes(page, expected):
    check(page.locator('.tl-lane.t').count() == len(expected), f'자막 줄이 {page.locator(".tl-lane.t").count()}개입니다(기대 {len(expected)})')
    check(page.locator('.tl-lane.t').evaluate_all('els => els.map(el => el.dataset.lang)') == list(expected), '자막 줄의 언어 순서가 다릅니다')
    check(page.locator('.tl-head.t').evaluate_all('els => els.map(el => el.dataset.lang)') == list(expected), '자막 줄 머리가 줄과 다릅니다')
    scales = []
    for lang, rows in expected.items():
        drawn = page.evaluate(LANE_JS, lang)
        check(len(drawn) == len(rows), f'{lang} 타임라인 요소가 {len(drawn)}개입니다(기대 {len(rows)})')
        for item, (start_at, end_at, _) in zip(sorted(drawn, key=lambda d: d['left']), rows):
            scales.append((item['left'] / start_at, item, start_at, end_at))
    scale = scales[0][0]
    for _, item, start_at, end_at in scales:
        check(abs(item['left'] - start_at * scale) <= TOLERANCE and abs(item['width'] - (end_at - start_at) * scale) <= TOLERANCE,
              f'{item["id"]}: 구간 {start_at}~{end_at}의 자리와 폭이 다릅니다({item["left"]:.1f}, {item["width"]:.1f}, 배율 {scale:.3f})')


def lane(env, page, ctx):
    start(env, page, ctx, '줄')
    check_lanes(page, CUES)
    rows = page.evaluate('''() => [...document.querySelectorAll(".tl-head.t, .tl-lane.t")].map((el) => ({lang: el.dataset.lang, head: el.classList.contains("tl-head"), height: el.getBoundingClientRect().height, top: el.getBoundingClientRect().top}))''')
    for lang in CUES:
        head, body = (next(r for r in rows if r['lang'] == lang and r['head'] is flag) for flag in (True, False))
        check(abs(head['top'] - body['top']) <= 1 and abs(head['height'] - body['height']) <= 1, f'{lang}: 줄 머리와 줄의 높이나 위치가 다릅니다({head}, {body})')
    check(page.evaluate(CUT_OFF_JS, '.tl-head.t') == [], f'자막 줄 머리 글이 잘립니다: {page.evaluate(CUT_OFF_JS, ".tl-head.t")}')
    check(timeline_cue(page, 't_KO0').get_attribute('aria-label') == '첫 눈이 내리던 밤', '자막 요소의 접근 이름이 글이 아닙니다')
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')
    page.locator('.tl-heads').scroll_into_view_if_needed()
    shot(page, ctx, 'text-lane')


def edit(env, page, ctx):
    target = start(env, page, ctx, '고치기')
    seek(page, 60)
    timeline_cue(page, 't_EN1').click()
    box(page).wait_for()
    check(box(page).input_value() == 'She opened the window', f'누른 자막의 편집 칸이 아닙니다: {box(page).input_value()}')
    check(panel(page).get_by_role('radiogroup', name='자막 언어').get_by_role('radio', name=re.compile('^EN')).get_attribute('aria-checked') == 'true', '누른 자막의 언어가 골라지지 않았습니다')
    page.wait_for_function('() => +document.querySelector(".pv-stage").dataset.frame === 240')
    check(timeline_cue(page, 't_EN1').get_attribute('aria-pressed') == 'true', '누른 자막이 타임라인에서 고른 모양이 아닙니다')
    sent = batches(page)
    box(page).fill('She closed the window')
    box(page).press('Enter')
    box(page).evaluate('el => el.blur()')
    wait_server(lambda: found(env, target, 't_EN1')['text'], 'She closed the window', '자막 글 저장')
    page.locator('.pv-cue[data-cue="t_EN1"]', has_text='She closed the window').wait_for()
    page.wait_for_timeout(500)
    check(len(sent) == 1, f'Enter 뒤 초점이 떠나며 저장 묶음이 {len(sent)}번 갔습니다')
    later = panel(page).get_by_role('button', name='시작 1프레임 뒤')
    for _ in range(4):
        later.click()
    wait_server(lambda: found(env, target, 't_EN1')['seq_in'], 244, '시작 네 번 누름')
    panel(page).get_by_role('button', name='끝 1프레임 앞').click()
    wait_server(lambda: found(env, target, 't_EN1')['seq_out'], 419, '끝 한 번 누름')
    check(page.locator('.toast').count() == 0, '잇단 구간 조정이 충돌하거나 실패했습니다')
    shot(page, ctx, 'text-edit')
    panel(page).get_by_role('button', name='자막 빼기').click()
    wait_server(lambda: [c['id'] for c in texts_of(env, target, 'EN')], ['t_EN0'], '자막 빼기')
    page.wait_for_function('() => !document.querySelector(`.tl-lane.t .clip.cue[data-cue="t_EN1"]`)')
    page.wait_for_function('() => document.activeElement?.closest(".cue-row")?.textContent.includes("The first snow fell")')
    timeline_cue(page, 't_KO1').click()
    page.keyboard.press('Delete')
    wait_server(lambda: [c['id'] for c in texts_of(env, target, 'KO')], ['t_KO0', 't_KO2'], 'Delete 키로 자막 빼기')
    check([c['id'] for c in doc_of(env, target)['cuts']] == ['c_back'], 'Delete 키가 컷까지 지웠습니다')


def added(env, target, lang, before):
    deadline = time.time() + 8
    while time.time() < deadline:
        fresh = [c for c in texts_of(env, target, lang) if c['id'] not in before]
        if fresh:
            check(len(fresh) == 1, f'자막이 {len(fresh)}개 생겼습니다')
            return fresh[0]
        time.sleep(0.1)
    raise AssertionError(f'{lang} 자막이 서버 문서에 생기지 않았습니다')


def add_trailer(env, page, ctx):
    target = start(env, page, ctx, '더하기')
    frame = seek(page, 540)
    toggle(page).click()
    panel(page).wait_for()
    before = {c['id'] for c in texts_of(env, target, 'KO')}
    add_button(page).click()
    cue = added(env, target, 'KO', before)
    length = round(2 * FPS)
    check((cue['seq_in'], cue['seq_out']) == (frame, frame + length), f'새 자막 구간이 {cue["seq_in"]}~{cue["seq_out"]}입니다(기대 {frame}~{frame + length})')
    check(cue['slot'] == 'caption' and cue['text'] == '', f'새 자막의 자리나 글이 다릅니다: {cue}')
    timeline_cue(page, cue['id']).wait_for()
    check(timeline_cue(page, cue['id']).get_attribute('aria-label') == '빈 자막', '빈 자막 요소에 접근 이름이 없습니다')
    page.wait_for_function('() => document.activeElement?.getAttribute("aria-label") === "자막 문구"')
    page.keyboard.type('새로 쓴 자막')
    page.keyboard.press('Enter')
    wait_server(lambda: found(env, target, cue['id'])['text'], '새로 쓴 자막', '새 자막 글 저장')
    page.locator(f'.pv-cue[data-cue="{cue["id"]}"]', has_text='새로 쓴 자막').wait_for()
    shot(page, ctx, 'text-add-trailer')


def add_shorts(env, page, ctx):
    page.set_default_timeout(10000)
    s = Shorts(env)
    short = s.project(ctx, '자막 더하기')
    open_shorts(env, page, short)
    radio(page, '고칠 것', '자막')
    page.locator('.cue-row', has_text='눈이 그치지').click()
    doc = s.doc(short)['doc']
    at = next(c['seq_in'] for c in doc['texts']['KO'] if c['id'] == 't_cap2')
    length = round(2 * doc['sequence']['fps']['num'] / doc['sequence']['fps']['den'])
    before = {c['id'] for c in doc['texts']['KO']}
    page.get_by_role('button', name='자막 더하기').click()
    cue = added(env, short, 'KO', before)
    check((cue['seq_in'], cue['seq_out']) == (at, at + length), f'숏츠 새 자막 구간이 {cue["seq_in"]}~{cue["seq_out"]}입니다(기대 {at}~{at + length})')
    page.wait_for_function('() => document.activeElement?.getAttribute("aria-label") === "자막 문구"')
    page.keyboard.type('숏츠에 더한 자막')
    page.keyboard.press('Enter')
    wait_server(lambda: found(env, short, cue['id'])['text'], '숏츠에 더한 자막', '숏츠 새 자막 글 저장')
    shot(page, ctx, 'text-add-shorts')


def add(env, page, ctx):
    add_trailer(env, page, ctx)
    add_shorts(env, page, ctx)


def srt(env, page, ctx):
    target = start(env, page, ctx, '가져오기', {'KO': CUES['KO']})
    toggle(page).click()
    radio(page, '자막 언어', re.compile('^EN'))
    panel(page).get_by_text('EN 자막이 없어요').wait_for()
    import_srt(page, panel(page), SRT)
    wait_server(lambda: len(texts_of(env, target, 'EN')), 2, 'SRT 가져오기')
    page.locator('.tl-lane.t[data-lang="EN"] .clip.cue').nth(1).wait_for()
    check(page.locator('.tl-lane.t[data-lang="EN"] .clip.cue').count() == 2, 'EN 타임라인 요소가 둘이 아닙니다')
    first = texts_of(env, target, 'EN')[0]
    seek(page, (first['seq_in'] + first['seq_out']) // 2)
    page.locator(f'.pv-cue[data-cue="{first["id"]}"]', has_text='Snow keeps falling').wait_for()
    shot(page, ctx, 'text-srt')


def first_cue(env, page, ctx):
    target = start(env, page, ctx, '첫 자막', {})
    check(page.locator('.tl-lane.t').count() == 0, '자막 없는 프로젝트에 자막 줄이 있습니다')
    toggle(page).click()
    panel(page).get_by_text('KO 자막이 없어요').wait_for()
    check(toggle(page).get_attribute('aria-pressed') == 'true', '자막 단추가 눌린 모양이 아닙니다')
    shot(page, ctx, 'caption-first-empty')
    add_button(page).click()
    cue = added(env, target, 'KO', set())
    check('caption' in doc_of(env, target)['text_slots'], '첫 자막에 하단 자막 자리가 만들어지지 않았습니다')
    page.locator('.tl-lane.t[data-lang="KO"] .clip.cue').wait_for()
    box(page).fill(LONG)
    box(page).press('Enter')
    wait_server(lambda: found(env, target, cue['id'])['text'], LONG, '첫 자막 글 저장')
    page.locator(f'.pv-cue[data-cue="{cue["id"]}"]').wait_for()
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')
    check(page.evaluate(CUT_OFF_JS, '.insp') == [], f'속성 칸 글이 잘립니다: {page.evaluate(CUT_OFF_JS, ".insp")}')
    shot(page, ctx, 'caption-first-added')


def srt_error(env, page, ctx):
    target = start(env, page, ctx, '잘못된 SRT', {'KO': CUES['KO']})
    toggle(page).click()
    import_srt(page, panel(page), '이건 자막 파일이 아닙니다', 'broken.srt')
    panel(page).get_by_text('SRT를 읽지 못했어요').wait_for()
    check(len(texts_of(env, target, 'KO')) == 3, '실패한 가져오기가 문서를 바꿨습니다')
    shot(page, ctx, 'caption-srt-error')
    radio(page, '자막 언어', re.compile('^EN'))
    import_srt(page, panel(page), SRT)
    wait_server(lambda: len(texts_of(env, target, 'EN')), 2, '다시 가져오기')
    panel(page).get_by_text('SRT를 읽지 못했어요').wait_for(state='detached')


def worker(env, page, ctx):
    page.route('**/api/me', json_route(200, WORKER))
    target = start(env, page, ctx, '작업자')
    sent = batches(page)
    timeline_cue(page, 't_KO0').click()
    box(page).wait_for()
    check(box(page).is_disabled(), '작업자 창에서 자막 글을 고칠 수 있습니다')
    for name in ('자막 더하기', 'SRT 가져오기', '자막 빼기'):
        check(panel(page).get_by_role('button', name=name).count() == 0, f'작업자 창에 「{name}」 단추가 있습니다')
    for name in ('시작 1프레임 앞', '시작 1프레임 뒤', '끝 1프레임 앞', '끝 1프레임 뒤'):
        check(panel(page).get_by_role('button', name=name).is_disabled(), f'작업자 창에서 「{name}」을 누를 수 있습니다')
    for name in ('상단 제목', '하단 자막'):
        check(panel(page).get_by_role('radio', name=name).is_disabled(), f'작업자 창에서 「{name}」을 고를 수 있습니다')
    page.keyboard.press('Delete')
    page.wait_for_timeout(500)
    check(sent == [] and len(texts_of(env, target, 'KO')) == 3, '작업자 창의 Delete 키가 자막을 지웠습니다')
    shot(page, ctx, 'caption-worker')


def focus_14(env, page, ctx):
    target = trailer(env, ctx, '초점')
    clip = env.seed.media(target, f'원본_{time.time_ns()}.mp4', 'no-scenes')
    env.dev.call('POST', f'/api/projects/{target["id"]}/library', {'media_ids': [clip['id']]})
    page.set_default_timeout(10000)
    open_text(env, page, target)
    toggle(page).click()
    page.wait_for_function('() => document.activeElement?.closest("[aria-label=\'자막 언어\']") !== null')
    page.keyboard.press('Escape')
    panel(page).wait_for(state='detached')
    check(toggle(page).evaluate('el => el === document.activeElement'), 'Esc로 닫은 뒤 초점이 자막 단추가 아닙니다')
    check(toggle(page).get_attribute('aria-pressed') == 'false', '닫았는데 자막 단추가 눌려 있습니다')
    toggle(page).click()
    panel(page).wait_for()
    toggle(page).click()
    panel(page).wait_for(state='detached')
    check(toggle(page).evaluate('el => el === document.activeElement'), '단추로 닫은 뒤 초점이 자막 단추가 아닙니다')
    timeline_cue(page, 't_KO1').click()
    box(page).wait_for()
    check(timeline_cue(page, 't_KO1').evaluate('el => el === document.activeElement'), '타임라인 자막을 누른 뒤 초점이 옮겨 갔습니다')
    panel(page).locator('.cue-row', has_text='첫 눈이').click()
    page.wait_for_function('() => document.activeElement?.getAttribute("aria-label") === "자막 문구"')
    page.locator('.tl-lane[data-track="V1"] .clip-body').click()
    page.get_by_role('complementary', name='고른 컷').wait_for()
    check(panel(page).count() == 0 and toggle(page).get_attribute('aria-pressed') == 'false', '컷을 골라도 자막 칸이 남습니다')
    check(page.locator('.tl-lane.t .clip.cue[aria-pressed="true"]').count() == 0, '컷을 골랐는데 자막도 고른 모양입니다')
    toggle(page).click()
    panel(page).wait_for()
    check(page.locator('.tl-lane[data-track="V1"] .clip.cut.on').count() == 0, '자막 칸을 열었는데 컷이 고른 모양으로 남았습니다')
    page.locator('.drawer-slot').get_by_role('button', name=re.compile('^원본_')).first.click()
    page.get_by_role('complementary', name='소스').wait_for()
    check(panel(page).count() == 0 and toggle(page).get_attribute('aria-pressed') == 'false', '원본 보기에서 자막 칸이 남습니다')
    toggle(page).click()
    panel(page).wait_for()
    check(page.get_by_role('complementary', name='소스').count() == 0, '자막 칸을 열었는데 타임라인 보기로 돌아오지 않았습니다')


def tab_15(env, page, ctx):
    start(env, page, ctx, '탭')
    timeline_cue(page, 't_KO0').click()
    panel(page).locator('.cue-row.on').focus()
    order = []
    for _ in range(7):
        page.keyboard.press('Tab')
        order.append(page.evaluate('() => document.activeElement.getAttribute("aria-label") || document.activeElement.textContent.trim()'))
    check(order[:5] == ['자막 문구', '시작 1프레임 앞', '시작 1프레임 뒤', '끝 1프레임 앞', '끝 1프레임 뒤'], f'Tab 순서가 다릅니다: {order}')
    box(page).fill('버릴 글')
    box(page).press('Escape')
    check(box(page).input_value() == '첫 눈이 내리던 밤' and panel(page).count() == 1, 'Esc가 쓰던 글을 되돌리지 않거나 칸을 닫았습니다')
    panel(page).locator('.cue-row.on').focus()
    page.keyboard.press('Escape')
    panel(page).wait_for(state='detached')


def narrow_16(env, page, ctx):
    rows = {'KO': [(0, 40, LONG * 2), (20, 200, 'https://tempest.example/' + 'a' * 80)], 'EN': [(0, 6, 'x')]}
    target = start(env, page, ctx, '좁은 폭', rows)
    first, second = sorted(page.evaluate(LANE_JS, 'KO'), key=lambda d: d['left'])
    check(first['bottom'] <= second['top'] + 0.5 or second['bottom'] <= first['top'] + 0.5, f'겹친 두 자막이 한 줄에 포개졌습니다: {first}, {second}')
    timeline_cue(page, 't_KO0').click()
    box(page).wait_for()
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')
    check(page.evaluate(CUT_OFF_JS, '.insp') == [], f'속성 칸 글이 잘립니다: {page.evaluate(CUT_OFF_JS, ".insp")}')
    check(page.evaluate(CUT_OFF_JS, '.tl-head.t') == [], '자막 줄 머리 글이 잘립니다')
    check(page.evaluate(CUT_OFF_JS, '.beatbar') == [], f'타임라인 도구 줄이 잘립니다: {page.evaluate(CUT_OFF_JS, ".beatbar")}')
    frame = panel(page).bounding_box()
    for button in panel(page).get_by_role('button').all():
        area = button.bounding_box()
        check(area['x'] >= frame['x'] - 0.5 and area['x'] + area['width'] <= frame['x'] + frame['width'] + 0.5, f'단추가 속성 칸 밖으로 밀렸습니다: {area}')
    check(len(texts_of(env, target, 'KO')) == 2, '보기만 했는데 자막이 바뀌었습니다')
    page.locator('.insp').scroll_into_view_if_needed()
    shot(page, ctx, 'caption-narrow-panel')
    page.locator('.tl-heads').scroll_into_view_if_needed()
    shot(page, ctx, 'caption-narrow-lane')


def error_17(env, page, ctx):
    target = start(env, page, ctx, '저장 실패')
    timeline_cue(page, 't_KO0').click()
    page.route('**/batch', json_route(500, {'error': 'Internal Server Error'}))
    box(page).fill('저장되지 않을 글')
    box(page).press('Enter')
    page.locator('.toast', has_text='서버에 저장하지 못했어요').wait_for()
    page.wait_for_function('() => document.querySelector(".cue-text").value === "첫 눈이 내리던 밤"')
    check(found(env, target, 't_KO0')['text'] == '첫 눈이 내리던 밤', '실패한 저장이 문서를 바꿨습니다')
    shot(page, ctx, 'caption-save-error')
    page.unroute('**/batch')
    box(page).fill('다시 저장한 글')
    box(page).press('Enter')
    wait_server(lambda: found(env, target, 't_KO0')['text'], '다시 저장한 글', '다시 저장')


def resize_18(env, page, ctx):
    start(env, page, ctx, '창 크기')
    timeline_cue(page, 't_KO1').click()
    box(page).fill('쓰는 중인 글')
    for width, height in ((1100, 800), (360, 800), (1440, 900)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(300)
        check(box(page).input_value() == '쓰는 중인 글', f'{width}: 쓰던 글이 사라졌습니다')
        check(page.evaluate(NO_OVERFLOW_JS), f'{width}: 가로 넘침이 생깁니다')
        check(page.evaluate(CUT_OFF_JS, '.insp') == [] and page.evaluate(CUT_OFF_JS, '.tl-head.t') == [], f'{width}: 자막 칸이나 줄 머리가 잘립니다')
        page.locator('.insp').scroll_into_view_if_needed()
        page.screenshot(path=str(ctx['out'] / f'caption-size-{width}x{height}.png'))


def check_bottom(page, ctx, cue_id, canvas, name):
    cue = page.locator(f'.pv-cue[data-cue="{cue_id}"]')
    cue.wait_for()
    drawn = page.evaluate(MEASURE_JS, [cue_id, *canvas])
    shot(page, ctx, name)
    check(0.80 <= drawn['bottom'] <= 1, f'{cue_id}: 자막 아래 끝이 화면 하단이 아닙니다(bottom {drawn["bottom"]:.3f})')
    check(drawn['left'] >= 0 and drawn['right'] <= 1, f'{cue_id}: 자막이 화면 밖으로 넘칩니다(left {drawn["left"]:.3f}, right {drawn["right"]:.3f})')
    return cue.locator('.pv-cue-line').first.evaluate('el => el.getClientRects().length')


def bottom_import(env, page, ctx):
    target = start(env, page, ctx, '하단 가져오기', {})
    check(doc_of(env, target)['text_slots'] == {}, '시험 전제: 새 프로젝트에 자막 자리가 이미 있습니다')
    toggle(page).click()
    panel(page).get_by_text('KO 자막이 없어요').wait_for()
    sent = batches(page)
    import_srt(page, panel(page), SRT, 'ko.srt')
    wait_server(lambda: len(texts_of(env, target, 'KO')), 2, 'SRT 가져오기')
    wait_server(lambda: doc_of(env, target)['text_slots'].get('caption', {}).get('anchor'), 'bottom', '가져오기가 만든 하단 자막 자리')
    first = texts_of(env, target, 'KO')[0]
    page.locator('.tl-lane.t[data-lang="KO"] .clip.cue').nth(1).wait_for()
    seek(page, (first['seq_in'] + first['seq_out']) // 2)
    check_bottom(page, ctx, first['id'], (2560, 1440), 'caption-bottom-import')
    check(sent == [], f'가져온 뒤 화면이 저장 묶음을 또 보냈습니다: {sent}')
    check(page.locator('.toast').count() == 0, 'SRT 가져오기 뒤 실패나 충돌 알림이 떴습니다')


def bottom_legacy(env, page, ctx):
    target = env.dev.project(f'기존 자막 {time.time_ns() % 100000}', 'promo_fhd', '글자 검증')
    still = env.seed.media(target, f'배경_{time.time_ns()}.png', data=dark_still())
    long = f'{LONG} {LONG}'
    ops = [{'op': 'cut.add', 'args': {'id': 'c_back', 'media': still['id'], 'src_in_t': {'num': 0, 'den': 1}, 'src_out_t': {'num': 12, 'den': 1}, 'seq_in': 0}},
           {'op': 'text.add', 'args': {'id': 't_none', 'lang': 'KO', 'seq_in': 30, 'seq_out': 150, 'text': long}},
           {'op': 'text.add', 'args': {'id': 't_named', 'lang': 'KO', 'slot': 'caption', 'seq_in': 180, 'seq_out': 330, 'text': long}},
           {'op': 'text.add', 'args': {'id': 't_head', 'lang': 'KO', 'slot': 'title', 'seq_in': 360, 'seq_out': 480, 'text': '상단 제목'}}]
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/batch', {'base_version': version, 'batch_id': f'legacy-{time.time_ns()}', 'ops': ops})
    page.set_default_timeout(10000)
    open_text(env, page, target)
    for cue_id, frame in (('t_none', 90), ('t_named', 250)):
        seek(page, frame)
        lines = check_bottom(page, ctx, cue_id, (1920, 1080), f'caption-bottom-{cue_id}')
        check(lines >= 2, f'{cue_id}: 긴 문장이 줄바꿈되지 않았습니다({lines}줄)')
    check(doc_of(env, target)['text_slots'] == {}, '보기만 했는데 자막 자리가 저장되었습니다')
    timeline_cue(page, 't_head').click()
    page.wait_for_function('() => document.querySelector(".cue-row.on")?.dataset.row === "t_head"')
    panel(page).get_by_role('button', name=re.compile('^페이드')).click()
    wait_server(lambda: doc_of(env, target)['text_slots'].get('title', {}).get('anim_in', {}).get('type'), 'fade', '정의 없는 상단 자리의 페이드 누름')
    check(doc_of(env, target)['text_slots']['title']['anchor'] == 'top', f'페이드를 누르자 상단 제목 자리가 {doc_of(env, target)["text_slots"]["title"]["anchor"]}로 저장되었습니다')
    timeline_cue(page, 't_named').click()
    radio(page, '자막 자리', '하단 자막')
    wait_server(lambda: doc_of(env, target)['text_slots'].get('caption', {}).get('anchor'), 'bottom', '정의 없는 자리의 「하단 자막」 누름')
    timeline_cue(page, 't_none').click()
    page.wait_for_function('() => document.querySelector(".cue-row.on")?.dataset.row === "t_none"')
    radio(page, '자막 자리', '하단 자막')
    wait_server(lambda: found(env, target, 't_none')['slot'], 'caption', '자리 없는 자막의 「하단 자막」 누름')
    check(panel(page).get_by_role('radio', name='하단 자막').evaluate('el => el === document.activeElement'), '「하단 자막」을 누른 뒤 초점이 그 단추에 없습니다')
    check(page.locator('.toast').count() == 0, '자막 자리 저장이 실패하거나 충돌했습니다')


def check_remove_at_end(page):
    card, remove = panel(page).locator('.cue-edit').bounding_box(), panel(page).get_by_role('button', name='자막 빼기').bounding_box()
    inset = card['x'] + card['width'] - remove['x'] - remove['width']
    check(inset <= 14, f'「자막 빼기」가 편집 칸 오른쪽 끝에 있지 않습니다(오른쪽 여백 {inset:.0f})')


def sizes(env, page, ctx):
    height = 800 if ctx['width'] == 1100 else 900
    page.set_viewport_size({'width': ctx['width'], 'height': height})
    start(env, page, ctx, '화면')
    timeline_cue(page, 't_KO0').click()
    box(page).wait_for()
    check(page.evaluate(NO_OVERFLOW_JS), '가로 넘침이 생깁니다')
    check(page.evaluate(CUT_OFF_JS, '.insp') == [], f'속성 칸 글이 잘립니다: {page.evaluate(CUT_OFF_JS, ".insp")}')
    check_remove_at_end(page)
    shot(page, ctx, f'caption-panel-{height}')


STATES = [
    ('text-lane', lane, [1440, 360], ()),
    ('text-edit', edit, [1440], ()),
    ('text-add', add, [1440], ()),
    ('text-srt', srt, [1440], ()),
    ('caption-bottom-import', bottom_import, [1440], ()),
    ('caption-bottom-legacy', bottom_legacy, [1440], ()),
    ('caption-first', first_cue, [1440, 360], ()),
    ('caption-srt-error', srt_error, [1440], ({'rule': 'console-error', 'selector': 'console', 'why': '잘못된 SRT의 400을 시험에서 일부러 부름'},)),
    ('caption-worker', worker, [1440], ()),
    ('caption-focus-14', focus_14, [1440], ()),
    ('caption-tab-15', tab_15, [1440], ()),
    ('caption-narrow-16', narrow_16, [360], ()),
    ('caption-error-17', error_17, [1440], ({'rule': 'console-error', 'selector': 'console', 'why': '저장 묶음의 500을 시험에서 일부러 반환'},)),
    ('caption-resize-18', resize_18, [1440], ()),
    ('caption-sizes', sizes, [1440, 1100, 360], ()),
]
