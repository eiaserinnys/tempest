from probe_support import check
from probe_shorts import open_shorts, wait_server
from probe_shorts_seed import Shorts, claim_for, fail_render, finish_render, heartbeat, render_fixture

NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'


def renders(env, target):
    return env.dev.call('GET', f'/api/projects/{target["id"]}/renders')['renders']


def start(s, target, langs):
    s.batch(target, [{'op': 'output.upsert', 'args': {'name': lang, 'lang': lang, 'preset': 'final'}} for lang in langs])
    return s.dev.call('POST', f'/api/projects/{target["id"]}/render', {'outputs': langs})['jobs']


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
    check(page.locator('.final').get_by_role('link', name='렌더').count() == 1, '렌더 없음 안내에 렌더 단추가 없습니다')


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


STATES = [
    ('final-render', render, ()), ('final-mixed', mixed, ()), ('final-failed-pick', failed_pick, ()), ('final-none', none, ()), ('final-error', error, ('failed',)), ('final-loading', loading, ()),
]
