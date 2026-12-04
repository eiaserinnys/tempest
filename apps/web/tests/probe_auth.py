import sqlite3

from probe_support import check


def invite_ended(env, page, ctx):
    target = env.dev.project(f'초대 {ctx["width"]}', 'trailer', '초대 시험')
    invite = env.dev.call('POST', '/api/invites', {'name': f'작업자 {ctx["width"]}', 'project_ids': [target['id']]})
    token = invite['url'].rsplit('/u/', 1)[1]
    page.goto(f'{env.google.url}/u/{token}')
    page.locator('.ptop .who-me', has_text='작업자').wait_for()
    check(page.evaluate('() => localStorage.getItem("tempest:worker")') == '1', '작업자 표시가 저장되지 않았습니다')
    with sqlite3.connect(env.dev.temp / 'db.sqlite') as db:
        db.execute('UPDATE invites SET expires_at = 1 WHERE id = ?', (invite['id'],))
    page.reload()
    page.get_by_role('heading', name='초대 링크가 끝났어요').wait_for()
    check(page.get_by_text('디렉터에게 새 링크를 받아 주세요').count() == 1, '새 링크 안내가 없습니다')
    check(page.get_by_role('link', name='디렉터 로그인').get_attribute('href') == '/auth/google', '작은 디렉터 로그인 링크가 없습니다')
    check(page.get_by_role('link', name='Google로 로그인').count() == 0, '초대가 끝난 작업자에게 Google 로그인 단추가 보입니다')


def expired(env, page, ctx):
    page.goto(f'{env.google.url}/u/no-such-token')
    page.get_by_role('heading', name='초대 링크가 끝났어요').wait_for()
    check(page.get_by_text('링크를 보낸 사람에게 새 링크를 받아 주세요').count() == 1, '만료 안내가 없습니다')


def denied(env, page, ctx):
    page.goto(f'{env.google.url}/auth/denied')
    page.get_by_role('heading', name='들어갈 수 없는 계정이에요').wait_for()
    check(page.get_by_role('link', name='다른 계정으로 로그인').get_attribute('href') == '/auth/google', '다른 계정 로그인 링크가 없습니다')


STATES = [('invite-ended', invite_ended, ('status',)), ('expired', expired, ('status',)), ('forbidden', denied, ())]
