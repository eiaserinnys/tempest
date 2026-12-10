import copy
import io
import re
import time

from PIL import Image

from probe_media import upload
from probe_support import check, check_radio_keys

NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
TPS = 254016000000
F = 4237833600
PX_PER_SECOND = 56
FPS = 60000 / 1001
WORKER = {'authorization': 'Bearer probe-worker'}


def clip(ref_id, name, start, end, extra=None, kind='file'):
    return {'ref_id': ref_id, 'ref_kind': kind, 'name': name, 'start_ticks': start * F, 'end_ticks': end * F,
            'in_ticks': 0, 'out_ticks': (end - start) * F, 'speed': 1, 'disabled': False, **(extra or {})}


def track(kind, index, clips, muted=False):
    return {'kind': kind, 'index': index, 'muted': muted, 'clips': clips}


PARSE = {
    'parser_version': 3,
    'ticks_per_second': TPS,
    'sequences': [
        {'id': 'seq-demo', 'name': '데모 가편집', 'w': 2560, 'h': 1440, 'frame_ticks': F, 'length_ticks': 600 * F, 'tracks': [
            track('video', 1, [clip('r_a', 'shot_a.mp4', 0, 240), clip('r_b', 'shot_b.mp4', 240, 480), clip('r_logo', 'logo_anim.mov', 480, 600)]),
            track('video', 2, [clip('r_title', 'title_card.png', 60, 180)]),
            track('video', 3, [clip('r_adj', 'Adjustment Layer', 0, 600, kind='generated')]),
            track('audio', 1, [clip('r_bgm', 'bgm.wav', 0, 600)]),
            track('audio', 2, [clip('r_sfx', 'whoosh.wav', 120, 180)]),
        ]},
        {'id': 'seq-broll', 'name': 'B롤 묶음', 'w': 2560, 'h': 1440, 'frame_ticks': F, 'length_ticks': 120 * F, 'tracks': [
            track('video', 1, [clip('r_a', 'shot_a.mp4', 0, 120)]),
            track('video', 2, [clip('r_adj', 'Adjustment Layer', 0, 120, kind='generated')]),
            track('audio', 1, [clip('r_sfx', 'whoosh.wav', 0, 60)]),
        ]},
    ],
    'refs': [
        {'ref_id': 'r_a', 'ref_kind': 'file', 'name': 'shot_a.mp4', 'path': 'D:/Demo/Footage/shot_a.mp4'},
        {'ref_id': 'r_b', 'ref_kind': 'file', 'name': 'shot_b.mp4', 'path': 'D:/Demo/Footage/Boss/shot_b.mp4'},
        {'ref_id': 'r_logo', 'ref_kind': 'file', 'name': 'logo_anim.mov', 'path': 'D:/Demo/Graphics/Logo/logo_anim.mov'},
        {'ref_id': 'r_title', 'ref_kind': 'file', 'name': 'title_card.png', 'path': 'D:/Demo/Graphics/title_card.png'},
        {'ref_id': 'r_adj', 'ref_kind': 'generated', 'name': 'Adjustment Layer', 'path': None},
        {'ref_id': 'r_bgm', 'ref_kind': 'file', 'name': 'bgm.wav', 'path': 'D:/Demo/Music/bgm.wav'},
        {'ref_id': 'r_sfx', 'ref_kind': 'file', 'name': 'whoosh.wav', 'path': 'D:/Demo/Audio/SFX/whoosh.wav'},
        {'ref_id': 'r_far', 'ref_kind': 'file', 'name': 'unused_take.mp4', 'path': 'D:/Demo/Old/unused_take.mp4'},
    ],
}


def _variant(edit):
    parse = copy.deepcopy(PARSE)
    edit(parse)
    return parse


def _many(parse):
    main = parse['sequences'][0]
    main['name'] = '데모 트레일러 v3 최종_자막 포함_1월 5일 디렉터 확인본'
    main['tracks'] = [
        track('video', 1, [clip('r_a', 'shot_a.mp4', 0, 240), clip('r_b', 'shot_b.mp4', 240, 480), clip('r_logo', 'logo_anim.mov', 480, 600)]),
        track('video', 2, [clip('r_title', 'title_card.png', 60, 180)]),
        track('video', 3, [clip('r_a', 'shot_a.mp4', 300, 360)]),
        track('video', 4, [clip('r_title', 'title_card.png', 400, 450)]),
        track('video', 5, [clip('r_adj', 'Adjustment Layer', 0, 600, kind='generated')]),
        track('video', 6, [clip('r_a', 'shot_a.mp4', 500, 560)]),
        track('audio', 1, [clip('r_bgm', 'bgm.wav', 0, 600)]),
        track('audio', 2, [clip('r_sfx', 'whoosh.wav', 120, 180)]),
        track('audio', 3, [clip('r_bgm', 'bgm.wav', 200, 260)]),
        track('audio', 4, [clip('r_sfx', 'whoosh.wav', 300, 330)]),
        track('audio', 5, [clip('r_bgm', 'bgm.wav', 0, 600)]),
    ]
    names = ['데모 트레일러 v2', '데모 트레일러 v1 러프', '티저 30초 세로 9x16', '보스전 하이라이트 (중첩)', '로고 인트로 3초', '음악 편집 120BPM 맞춤', 'Sequence 01']
    for i, name in enumerate(names):
        extra = copy.deepcopy(parse['sequences'][1])
        extra['id'] = f'seq-x{i}'
        extra['name'] = name
        parse['sequences'].append(extra)


def _two_on_v2(parse):
    parse['sequences'][0]['tracks'][1] = track('video', 2, [clip('r_title', 'title_card.png', 60, 180), clip('r_title', 'title_card.png', 300, 360)])


MANY = _variant(_many)
TWO_ON_V2 = _variant(_two_on_v2)


def png_bytes():
    out = io.BytesIO()
    Image.new('RGB', (320, 180), (40, 90, 160)).save(out, format='PNG')
    return out.getvalue()


def library(env, width):
    category = f'프리미어 시험 {width} {time.time_ns() % 1000000}'
    target = env.dev.project(f'데모 트레일러 {width}', 'longform', category)
    footage = env.dev.project(f'데모 촬영본 {width}', 'longform', category)
    seed = env.seed
    media = {
        'shot_a': seed.media(footage, 'shot_a.mp4'),
        'shot_b1': seed.media(footage, 'shot_b.mp4'),
        'shot_b2': seed.media(target, 'shot_b.mp4', data=b'second-take' * 128),
        'title': seed.media(footage, 'title_card.png', data=png_bytes()),
        'bgm': seed.media(footage, 'bgm.wav', 'music', (seed.fixtures / 'theme.wav').read_bytes()),
    }
    return target, media


def claim_parse(env, media_id, fail=False, result=None):
    for _ in range(20):
        found = env.dev.call('POST', '/api/jobs/claim', {'worker_id': 'probe-prproj', 'kinds': ['prproj_parse']}, headers=WORKER)
        check(found is not None, f'{media_id}의 .prproj 해석 작업이 없습니다')
        job = found['job']
        mine = job['media_id'] == media_id
        if mine and fail:
            env.dev.call('POST', f'/api/jobs/{job["id"]}/fail', {'worker_id': 'probe-prproj', 'error': '.prproj 압축을 풀지 못함'}, headers=WORKER)
        else:
            env.dev.call('POST', f'/api/jobs/{job["id"]}/complete', {'worker_id': 'probe-prproj', 'result': (result if mine else None) or PARSE}, headers=WORKER)
        if mine:
            return
    raise AssertionError('.prproj 해석 작업을 찾지 못했습니다')


def prepared(env, width, bound=False, result=None):
    target, media = library(env, width)
    prproj = upload(env.dev, target['id'], 'demo_trailer_rough.prproj', f'gzip-xml-{width}-{time.time_ns()}'.encode())
    claim_parse(env, prproj['id'], result=result)
    if bound:
        bind = lambda ref, media_id: env.dev.call('POST', f'/api/media/{prproj["id"]}/prproj/bind', {'ref_id': ref, 'media_id': media_id})
        bind('r_b', media['shot_b1']['id'])
        bind('r_logo', media['shot_a']['id'])
        bind('r_sfx', media['bgm']['id'])
    return target, media, prproj


def open_import(env, page, target):
    page.goto(f'{env.dev.url}/p/{target["id"]}/import')
    page.locator('.imp').wait_for()


def seq_button(page):
    return page.locator('.seq-pick > button[aria-haspopup=listbox]')


def choose(page, name):
    seq_button(page).click()
    page.get_by_role('listbox', name='시퀀스').get_by_role('option').filter(has=page.get_by_text(name, exact=True)).click()
    page.locator('.map-tbl tbody tr').first.wait_for()


def no_count(page):
    label = page.locator('.imp-go').inner_text().strip()
    check(label == '컷 가져오기' and page.locator('.imp-go').is_disabled(), f'수를 모르는데 가져오기 단추가 「{label}」입니다')


def row(page, name):
    return page.locator('.map-tbl tbody tr[data-ref]', has=page.get_by_text(name, exact=True))


def import_button(page):
    return page.get_by_role('button', name=re.compile(r'^컷 \d+개 가져오기$'))


def find_and_pick(page, name, query, pick):
    row(page, name).get_by_role('button', name='찾기').click()
    search = page.get_by_role('searchbox', name='라이브러리 파일 찾기')
    check(search.evaluate('el => el === document.activeElement'), f'{name} 찾기를 열었는데 첫 초점이 찾기 칸이 아닙니다')
    search.fill(query)
    page.locator('.pick-list').get_by_role('button', name=re.compile(re.escape(pick))).first.click()
    page.wait_for_function('name => ![...document.querySelectorAll(".map-tbl tr[data-ref]")].some(tr => tr.dataset.name === name && tr.dataset.state !== "ok")', arg=name)


def upload_and_map(env, page, ctx):
    target, media = library(env, ctx['width'])
    open_import(env, page, target)
    check(page.get_by_role('navigation', name='편집기').get_by_role('link', name='Premiere에서 가져오기').get_attribute('aria-current') == 'page', 'Premiere에서 가져오기 탭이 고른 탭이 아닙니다')
    with page.expect_file_chooser() as chooser:
        page.get_by_role('button', name='.prproj 올리기').first.click()
    chooser.value.set_files(files=[{'name': 'demo_trailer_rough.prproj', 'mimeType': 'application/octet-stream', 'buffer': f'gzip-{ctx["width"]}-{time.time_ns()}'.encode()}])
    page.get_by_text('해석 중').first.wait_for(timeout=15000)
    prproj = [m for m in env.dev.call('GET', f'/api/media?project_id={target["id"]}') if m['kind'] == 'prproj']
    check(len(prproj) == 1, f'화면에서 올린 .prproj가 서버에 없습니다: {prproj}')
    claim_parse(env, prproj[0]['id'])
    seq_button(page).wait_for(timeout=10000)
    check(page.locator('.srcfile').get_by_text('시퀀스 2').count() == 1, '파일 줄에 시퀀스 수가 없습니다')
    choose(page, '데모 가편집')
    check(row(page, 'whoosh.wav').locator('.badge', has_text='없음').count() == 1, '대응표에 whoosh.wav 없음 행이 없습니다')
    check(row(page, 'shot_b.mp4').locator('.badge', has_text='이름 같음').count() == 1, '대응표에 shot_b.mp4 이름 같음 행이 없습니다')
    check(row(page, 'Adjustment Layer').locator('.badge', has_text='생성 미디어').count() == 1, '생성 미디어 행이 없습니다')
    check(page.get_by_text('시퀀스 밖에서 못 찾은 파일 1개는 가져오기를 막지 않아요').count() == 1, '시퀀스 밖 안내 띠가 없습니다')
    button = import_button(page)
    check(button.is_disabled(), '미대응이 남았는데 가져오기가 켜져 있습니다')
    filters = page.get_by_role('radiogroup', name='대응')
    filters.get_by_role('radio', name=re.compile('^없음')).click()
    check(page.locator('.map-tbl tbody tr[data-ref]').count() == 2, '없음 거르기가 없음 행 둘만 남기지 않습니다')
    filters.get_by_role('radio', name=re.compile('^전체')).click()
    candidates = row(page, 'shot_b.mp4').get_by_role('radio')
    check(candidates.count() == 2, f'이름 같음 후보가 둘이 아닙니다: {candidates.count()}')
    candidates.nth(1).click()
    row(page, 'shot_b.mp4').get_by_role('button', name='이걸로').click()
    page.wait_for_function('() => [...document.querySelectorAll(".map-tbl tr[data-ref]")].some(tr => tr.dataset.name === "shot_b.mp4" && tr.dataset.state === "ok")')
    bound = env.dev.call('POST', f'/api/media/{prproj[0]["id"]}/prproj/map', {'sequence': 'seq-demo'})
    check(any(m['ref_id'] == 'r_b' and m['media_id'] == media['shot_b2']['id'] for m in bound['matched']), f'이걸로 고른 후보로 묶이지 않았습니다: {bound["matched"]}')
    check(button.is_disabled(), '없음 행이 남았는데 가져오기가 켜져 있습니다')
    find_and_pick(page, 'whoosh.wav', 'bgm', 'bgm.wav')
    find_and_pick(page, 'logo_anim.mov', 'shot_a', 'shot_a.mp4')
    page.wait_for_function('() => !document.querySelector(".imp-go").disabled')
    check(button.is_enabled(), '없음 행을 모두 정했는데 가져오기가 꺼져 있습니다')
    left = env.dev.call('POST', f'/api/media/{prproj[0]["id"]}/prproj/map', {'sequence': 'seq-demo'})['unmatched']
    check(left == [], f'서버 대응표에 미대응이 남았습니다: {left}')


def unmatched(env, page, ctx):
    target, _, _ = prepared(env, ctx['width'])
    open_import(env, page, target)
    choose(page, '데모 가편집')
    check(import_button(page).is_disabled(), '미대응이 남았는데 가져오기가 켜져 있습니다')
    check(page.get_by_text('정할 파일 3개가 남았어요').count() == 1, '남은 미대응 수 안내가 없습니다')
    texts = row(page, 'shot_b.mp4').get_by_role('radio').all_inner_texts()
    check(len(texts) == 2 and texts[0] != texts[1], f'이름 같음 후보 둘의 글이 같습니다: {texts}')


def import_tracks(env, page, ctx):
    target, media, prproj = prepared(env, ctx['width'], bound=True)
    open_import(env, page, target)
    choose(page, '데모 가편집')
    side = page.get_by_role('complementary', name='가져올 것')
    count = int(side.locator('[data-cuts]').get_attribute('data-cuts'))
    check(import_button(page).inner_text().strip() == f'컷 {count}개 가져오기', '가져오기 단추의 컷 수가 가져올 것과 다릅니다')
    import_button(page).click()
    page.wait_for_url(re.compile(r'/p/[^/]+/edit$'))
    page.locator('.tl-canvas').wait_for()
    doc = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']
    check(len(doc['cuts']) == count, f'서버 문서의 컷 {len(doc["cuts"])}개가 가져올 것 {count}개와 다릅니다')
    heads = page.locator('.tl-head[data-track]').evaluate_all('els => els.map(el => el.dataset.track)')
    check(heads[:2] == ['V2', 'V1'] and 'A1' in heads and 'A2' in heads, f'트랙 머리가 V2, V1, A 순이 아닙니다: {heads}')
    for name in ('V1', 'V2', 'A1', 'A2'):
        check(page.locator(f'.tl-lane[data-track="{name}"]').count() == 1, f'{name} 줄이 그려지지 않았습니다')
    v2 = [c for c in doc['cuts'] if c['track'] == 2][0]
    clip_box = page.locator('.tl-lane[data-track="V2"] .clip.cut').first.bounding_box()
    canvas = page.locator('.tl-canvas').bounding_box()
    expected = v2['seq_in'] * PX_PER_SECOND / FPS
    check(abs(clip_box['x'] - canvas['x'] - expected) <= 2, f'V2 컷이 {clip_box["x"] - canvas["x"]:.1f}px에 있습니다(기대 {expected:.1f}px)')
    check(page.locator('.tl-lane[data-track="A2"] .clip.aud').count() == 1, 'A2 소리 클립이 없습니다')
    check(page.get_by_text('음악을 올리면 박자를 찾아요').count() == 0, '소리 클립이 있는데 음악을 올리라는 안내가 있습니다')
    page.locator('.tl-lane[data-track="V2"] .clip-body').first.click()
    page.locator('.pv-still.on').wait_for()
    check(page.locator('.pv-still.on').get_attribute('src'), '그림 소스 컷에서 정지 그림을 보이지 않습니다')
    page.get_by_role('button', name='되돌리기').click()
    page.wait_for_function('() => document.querySelectorAll(".clip.cut").length === 0')
    check(env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']['cuts'] == [], '가져오기를 되돌리지 못했습니다')
    page.get_by_role('button', name='다시 하기').click()
    page.wait_for_function('n => document.querySelectorAll(".clip.cut").length === n', arg=count)


def parsing(env, page, ctx):
    target, _ = library(env, ctx['width'])
    prproj = upload(env.dev, target['id'], 'demo_trailer_rough.prproj', f'parsing-{time.time_ns()}'.encode())
    open_import(env, page, target)
    page.get_by_text('해석 중').first.wait_for()
    check(page.locator('.imp .skeleton').count() > 0, '해석 중에 표 자리 뼈대가 없습니다')
    check(page.locator('.ptop').is_visible() and page.locator('.imp-side').is_visible(), '해석 중에 화면 틀이 먼저 서지 않습니다')
    check(import_button(page).count() == 0 or import_button(page).is_disabled(), '해석 중에 가져오기가 켜져 있습니다')
    claim_parse(env, prproj['id'], fail=True)
    retry = page.get_by_role('button', name='다시 처리')
    retry.wait_for(timeout=10000)
    check(page.get_by_text('.prproj를 읽지 못했어요').count() == 1, '해석 실패 안내가 없습니다')
    retry.click()
    page.get_by_text('해석 중').first.wait_for()
    status = env.dev.call('GET', f'/api/media/{prproj["id"]}')['status']
    check(status == 'transcoding', f'다시 처리 뒤 .prproj 상태가 {status}입니다')
    claim_parse(env, prproj['id'])
    seq_button(page).wait_for(timeout=10000)


def keys(env, page, ctx):
    target, _, _ = prepared(env, ctx['width'])
    open_import(env, page, target)
    choose(page, '데모 가편집')
    check_radio_keys(page, page.get_by_role('radiogroup', name='대응'), '대응 거르기')
    opener = row(page, 'whoosh.wav').get_by_role('button', name='찾기')
    opener.click()
    search = page.get_by_role('searchbox', name='라이브러리 파일 찾기')
    check(search.evaluate('el => el === document.activeElement'), '찾기를 열었는데 첫 초점이 찾기 칸이 아닙니다')
    page.keyboard.press('Tab')
    check(page.evaluate('() => !!document.activeElement.closest(".pick-list")'), '찾기 칸 다음 Tab이 후보 목록으로 가지 않습니다')
    page.keyboard.press('Escape')
    check(search.count() == 0, 'Esc로 찾기가 닫히지 않습니다')
    page.evaluate('() => new Promise(requestAnimationFrame)')
    check(opener.evaluate('el => el === document.activeElement'), '찾기를 닫은 뒤 초점이 찾기 단추로 돌아가지 않습니다')
    choose(page, 'B롤 묶음')
    page.wait_for_function('() => [...document.querySelectorAll(".map-tbl tr[data-ref]")].some(tr => tr.dataset.name === "whoosh.wav")')
    check(import_button(page).is_disabled(), 'B롤 묶음: 없음 행이 남았는데 가져오기가 켜져 있습니다')
    page.get_by_role('checkbox', name=re.compile('^A1')).click()
    page.wait_for_function('() => !document.querySelector(".imp-go").disabled')
    check(page.locator('.map-tbl tr[data-ref]', has=page.get_by_text('whoosh.wav', exact=True)).count() == 0, '제외한 트랙의 파일이 대응표에 남아 있습니다')


def resize(env, page, ctx):
    target, _, _ = prepared(env, ctx['width'])
    open_import(env, page, target)
    choose(page, '데모 가편집')
    row(page, 'whoosh.wav').get_by_role('button', name='찾기').click()
    page.get_by_role('searchbox', name='라이브러리 파일 찾기').fill('bgm')
    page.set_viewport_size({'width': 360, 'height': 1000})
    page.wait_for_timeout(200)
    check(page.evaluate(NO_OVERFLOW_JS), '좁은 폭에서 가로 넘침이 생깁니다')
    check(page.get_by_role('searchbox', name='라이브러리 파일 찾기').input_value() == 'bgm', '폭을 바꾸자 찾기 글이 사라집니다')
    page.set_viewport_size({'width': ctx['width'], 'height': 1000})
    page.wait_for_timeout(200)
    check(page.evaluate(NO_OVERFLOW_JS), '넓은 폭으로 돌아오자 가로 넘침이 생깁니다')


def media_retry(env, page, ctx):
    width = ctx['width']
    category = f'다시 처리 시험 {width} {time.time_ns() % 1000000}'
    project = env.dev.project(f'다시 처리 {width}', 'longform', category)
    broken = env.seed.media(project, f'broken_take_{width}.mp4', 'failed')
    page.goto(f'{env.dev.url}/library?scope={project["category_id"]}')
    region = page.get_by_role('region', name=broken['name'])
    region.get_by_text('처리 실패').wait_for()
    region.get_by_role('button', name='다시 처리').click()
    region.get_by_text('처리 중').wait_for()
    check(region.get_by_role('button', name='다시 처리').count() == 0, '다시 처리 뒤에도 단추가 남아 있습니다')
    status = env.dev.call('GET', f'/api/media/{broken["id"]}')['status']
    check(status == 'transcoding', f'다시 처리 뒤 서버 미디어 상태가 {status}입니다')
    again = env.seed.media(project, f'broken_again_{width}.mp4', 'failed')
    page.goto(f'{env.dev.url}/p/{project["id"]}')
    line = page.locator('.up-row', has=page.get_by_text(again['name'], exact=True))
    line.get_by_role('button', name='다시 처리').click()
    line.get_by_text('처리 중').wait_for()
    check(env.dev.call('GET', f'/api/media/{again["id"]}')['status'] == 'transcoding', '올리기 목록의 다시 처리가 서버 상태를 바꾸지 않았습니다')
    page.goto(f'{env.dev.url}/library?scope={project["category_id"]}')
    page.get_by_role('button', name='다시 처리').first.wait_for()


def none(env, page, ctx):
    target, _ = library(env, ctx['width'])
    open_import(env, page, target)
    page.get_by_text('올린 .prproj가 없어요').wait_for(timeout=10000)
    page.wait_for_timeout(500)
    check(page.locator('.imp-side .skeleton').count() == 0, '.prproj가 없는데 가져올 것 판에 뼈대가 남아 있습니다')
    no_count(page)


def waiting(env, page, ctx):
    target, _ = library(env, ctx['width'])
    upload(env.dev, target['id'], 'demo_trailer_rough.prproj', f'wait-{time.time_ns()}'.encode())
    open_import(env, page, target)
    page.get_by_text('해석 중').first.wait_for()
    no_count(page)


def failed(env, page, ctx):
    target, _ = library(env, ctx['width'])
    prproj = upload(env.dev, target['id'], 'demo_trailer_rough.prproj', f'fail-{time.time_ns()}'.encode())
    open_import(env, page, target)
    claim_parse(env, prproj['id'], fail=True)
    page.get_by_text('.prproj를 읽지 못했어요').wait_for(timeout=10000)
    page.wait_for_timeout(300)
    check(page.locator('.imp-side .skeleton').count() == 0, '해석 실패인데 가져올 것 판에 뼈대가 남아 있습니다')
    no_count(page)


def sequences(env, page, ctx):
    target, _ = library(env, ctx['width'])
    prproj = upload(env.dev, target['id'], 'demo_trailer_rough.prproj', f'seqs-{time.time_ns()}'.encode())
    claim_parse(env, prproj['id'], result=MANY)
    open_import(env, page, target)
    button = seq_button(page)
    button.wait_for(timeout=10000)
    page.locator('.map-tbl tbody tr').first.wait_for()
    check(button.count() == 1 and page.get_by_role('radiogroup', name='시퀀스').count() == 0, '시퀀스 고르기가 고르기 칸 하나가 아닙니다')
    fit = button.evaluate('''el => { const row = el.closest('.imp-tools').getBoundingClientRect(); const r = el.getBoundingClientRect(); const name = el.querySelector('.ell');
      return { page: document.documentElement.scrollWidth <= innerWidth, row: r.right <= row.right + 0.5, whole: Math.abs(r.width - row.width) <= 1,
        tail: [...el.querySelectorAll('.picker-n, :scope > svg')].every((n) => { const b = n.getBoundingClientRect(); return b.width > 0 && b.right <= Math.min(r.right, innerWidth) + 0.5; }),
        ellipsis: name.scrollWidth <= name.clientWidth || getComputedStyle(name).textOverflow === 'ellipsis' }; }''')
    check(fit['page'] and fit['row'] and fit['tail'] and fit['ellipsis'], f'긴 시퀀스 이름에서 고르기 칸이 줄 밖으로 넘칩니다: {fit}')
    if ctx['width'] <= 720:
        check(fit['whole'], f'좁은 폭에서 고르기 칸이 줄 전체 폭이 아닙니다: {fit}')
    button.focus()
    page.keyboard.press('Enter')
    options = page.get_by_role('listbox', name='시퀀스').get_by_role('option')
    options.first.wait_for()
    texts = options.all_inner_texts()
    check(len(texts) == 9, f'펼친 목록 행이 {len(texts)}개입니다')
    check(all(re.search(r'컷 \d+', t) and re.search(r'\d+:\d{2}\.\d{2}', t) for t in texts), f'목록 행에 컷 수와 길이가 없습니다: {texts}')
    check(page.evaluate('() => document.activeElement.getAttribute("role") === "option"'), '펼친 뒤 초점이 목록 행에 없습니다')
    page.keyboard.press('ArrowDown')
    check(options.nth(1).evaluate('el => el === document.activeElement'), '아래 화살표가 다음 행으로 가지 않습니다')
    page.keyboard.press('Escape')
    check(options.count() == 0, 'Esc로 목록이 닫히지 않습니다')
    check(button.evaluate('el => el === document.activeElement'), 'Esc 뒤 초점이 고르기 칸으로 돌아오지 않습니다')
    page.keyboard.press('Enter')
    options.first.wait_for()
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    check(options.count() == 0 and '데모 가편집' not in button.inner_text() and 'B롤 묶음' in button.inner_text(), f'Enter로 고른 시퀀스가 고르기 칸에 없습니다: {button.inner_text()}')
    page.locator('.map-tbl tbody tr').first.wait_for()
    button.click()
    options.first.wait_for()


def many_tracks(env, page, ctx):
    target, _, _ = prepared(env, ctx['width'], bound=True, result=MANY)
    open_import(env, page, target)
    page.wait_for_function('() => { const b = document.querySelector(".imp-go"); return b && !b.disabled; }', timeout=10000)
    import_button(page).click()
    page.wait_for_url(re.compile(r'/p/[^/]+/edit$'))
    page.locator('.tl-canvas').wait_for()
    tl = page.locator('section.tl')
    check(page.locator('.tl-head[data-track]').count() == 11, '트랙 머리가 11줄이 아닙니다')
    check(tl.evaluate('el => el.scrollHeight > el.clientHeight && el.scrollWidth > el.clientWidth'), '타임라인 스크롤 영역이 두 방향을 맡지 않습니다')
    tl.evaluate('el => { el.scrollTop = el.scrollHeight; }')
    page.wait_for_timeout(100)
    ruler = page.locator('.tl-ruler').bounding_box()
    box = tl.bounding_box()
    check(abs(ruler['y'] - box['y']) <= 1, f'끝까지 내리자 눈금 줄이 {ruler["y"] - box["y"]:.1f}px 떨어졌습니다')
    head = page.locator('.tl-head[data-track="A5"]').bounding_box()['x']
    tl.evaluate('el => { el.scrollLeft = el.scrollWidth; }')
    page.wait_for_timeout(100)
    moved = page.locator('.tl-head[data-track="A5"]').bounding_box()['x']
    check(abs(moved - head) <= 1, f'오른쪽으로 밀자 트랙 머리가 {moved - head:.1f}px 움직였습니다')
    tl.evaluate('el => { el.scrollTop = 0; el.scrollLeft = 0; }')


def v2_delete(env, page, ctx):
    target, _, _ = prepared(env, ctx['width'], bound=True, result=TWO_ON_V2)
    open_import(env, page, target)
    page.wait_for_function('() => { const b = document.querySelector(".imp-go"); return b && !b.disabled; }', timeout=10000)
    import_button(page).click()
    page.wait_for_url(re.compile(r'/p/[^/]+/edit$'))
    cuts = page.locator('.tl-lane[data-track="V2"] .clip-body')
    cuts.first.wait_for()
    check(cuts.count() == 2, f'V2 컷이 {cuts.count()}개입니다')
    cuts.nth(1).focus()
    page.keyboard.press('Enter')
    page.keyboard.press('Delete')
    page.wait_for_function('() => document.querySelectorAll(\'.tl-lane[data-track="V2"] .clip-body\').length === 1')
    page.wait_for_timeout(100)
    lane = page.evaluate('() => document.activeElement.closest(".tl-lane")?.dataset.track ?? null')
    check(lane == 'V2', f'V2 컷을 지운 뒤 초점이 {lane} 줄에 있습니다')
    page.locator('section.tl').evaluate('el => { el.scrollLeft = 0; }')


STATES = [
    ('prproj-map', upload_and_map, ()), ('prproj-unmatched', unmatched, ()), ('prproj-import', import_tracks, ()), ('prproj-parsing', parsing, ()),
    ('prproj-keys', keys, ()), ('media-retry', media_retry, ()), ('prproj-none', none, ()), ('prproj-wait', waiting, ()), ('prproj-fail', failed, ()),
    ('prproj-seqs', sequences, ('list',)), ('editor-many-tracks', many_tracks, ()), ('editor-v2-delete', v2_delete, ()),
]
