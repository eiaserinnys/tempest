import re

from probe_captions import LONG, box, shot, start, timeline_cue
from probe_shorts import open_shorts
from probe_shorts_seed import EDIT, Shorts
from probe_support import check

REVEAL_JS = '''() => { const card = document.querySelector('.insp .cue-edit'); const frame = card.closest('.insp'), row = card.previousElementSibling;
  const view = frame.getBoundingClientRect(), top = row.getBoundingClientRect().top, bottom = card.getBoundingClientRect().bottom;
  return {top: top - view.top, under: view.bottom - bottom, tall: bottom - top > view.height, scroll: frame.scrollTop, page: scrollY}; }'''
PICKED_JS = '(id) => document.querySelector(".insp .cue-edit")?.previousElementSibling.dataset.row === id'


def many_cues():
    def rows(label):
        return [(i * 45, i * 45 + 40, label.format(i + 1)) for i in range(20)]
    cues = {'KO': rows('{}번째 자막 줄입니다'), 'EN': rows('Line {}')}
    cues['KO'][9] = (*cues['KO'][9][:2], LONG * 10)
    return cues


def revealed(page, cue_id, what):
    page.wait_for_function(PICKED_JS, arg=cue_id)
    page.wait_for_timeout(200)
    seen = page.evaluate(REVEAL_JS)
    check(seen['top'] >= -0.5 and (seen['tall'] or seen['under'] >= -0.5), f'{what}: 고른 행과 편집 칸이 자막 칸 밖에 있습니다({seen})')
    check(seen['page'] == 0, f'{what}: 창이 함께 밀렸습니다({seen})')
    return seen


def row_top(page, cue_id):
    return page.locator(f'.insp [data-row="{cue_id}"]').bounding_box()['y']


def reveal_stacked(page):
    for cue_id in ('t_KO17', 't_KO2', 't_EN17', 't_KO15'):
        cue = timeline_cue(page, cue_id)
        cue.scroll_into_view_if_needed()
        page.wait_for_timeout(300)
        before = page.evaluate('() => scrollY')
        cue.click()
        box(page).wait_for()
        page.wait_for_function(PICKED_JS, arg=cue_id)
        page.wait_for_timeout(300)
        after = page.evaluate('() => scrollY')
        check(after == before, f'{cue_id}: 창 스크롤이 {before}에서 {after}로 바뀌었습니다')


def reveal(env, page, ctx):
    if ctx['width'] == 1100:
        page.set_viewport_size({'width': 1100, 'height': 800})
    start(env, page, ctx, '많은 자막', many_cues())
    if ctx['width'] == 360:
        reveal_stacked(page)
        return
    for cue_id, what in (('t_KO17', '닫힌 칸을 타임라인으로 열기'), ('t_KO2', '위쪽 자막으로 옮기기'), ('t_KO15', '아래쪽 자막으로 옮기기')):
        timeline_cue(page, cue_id).click()
        revealed(page, cue_id, what)
        check(timeline_cue(page, cue_id).evaluate('el => el === document.activeElement'), f'{what}: 초점이 누른 타임라인 자막에 없습니다')
        shot(page, ctx, f'caption-reveal-{cue_id}')
    still = page.evaluate(REVEAL_JS)['scroll'], row_top(page, 't_KO14')
    timeline_cue(page, 't_KO14').click()
    check((revealed(page, 't_KO14', '보이는 이웃 자막')['scroll'], row_top(page, 't_KO14')) == still, '이미 보이는 자막을 눌렀는데 목록이 움직였습니다')
    page.locator('.insp').evaluate('el => { el.scrollTop = 0; }')
    timeline_cue(page, 't_KO14').click()
    revealed(page, 't_KO14', '목록을 올린 뒤 같은 자막 다시 누르기')
    timeline_cue(page, 't_EN17').click()
    revealed(page, 't_EN17', '다른 언어 줄')
    timeline_cue(page, 't_KO9').click()
    tall = revealed(page, 't_KO9', '칸보다 긴 편집 칸')
    check(tall['tall'] and tall['top'] <= 20, f'칸보다 긴 편집 칸은 행 위쪽이 먼저 보여야 합니다({tall})')
    shot(page, ctx, 'caption-reveal-tall')


def reveal_shorts(env, page, ctx):
    shorts = Shorts(env)
    target = shorts.project(ctx, '많은 자막')
    shorts.batch(target, [{'op': 'text.add', 'args': {'id': f't_m{i}', 'lang': 'KO', 'slot': 'caption', 'seq_in': (95 + i * 6) * EDIT, 'seq_out': (100 + i * 6) * EDIT,
                                                      'text': f'{i + 1}번째 더한 자막'}} for i in range(18)])
    open_shorts(env, page, target)

    def clip(number):
        return page.locator('.stl .clip.cue', has_text=re.compile(f'^{number}번째 더한 자막$'))

    for number, what in ((16, '다른 탭에서 타임라인 누름'), (2, '위쪽 자막으로 옮기기'), (17, '아래쪽 자막으로 옮기기')):
        clip(number).click()
        revealed(page, f't_m{number - 1}', what)
        check(clip(number).evaluate('el => el === document.activeElement'), f'{what}: 초점이 누른 타임라인 자막에 없습니다')
        shot(page, ctx, f'caption-reveal-shorts-{number}')


STATES = [('caption-reveal', reveal, [1440, 1100, 360], ())]
SHORTS_STATES = [('caption-reveal-shorts', reveal_shorts, [1440], ())]
