import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from probe_support import ServerProcess, check, check_chips, json_route  # noqa: E402

WIDTHS = [1440, 360]
THEMES = ['dark']
HEIGHTS = {1440: 900, 1100: 800, 360: 740}
OPEN = '종류 편집'
TITLE = '프로젝트 종류'
KINDS_URL = '**/api/project-kinds'
LONG_NAMES = ['가로 긴 이름의 본편 영상 첫 번째', '세로 긴 이름의 짧은 영상 두 번째', '정사각 긴 이름의 홍보 영상 세 번째', '긴 이름의 세로 광고 영상 네 번째']
POP = ({'rule': 'overlap', 'selector': ':not(.pop, .pop *)', 'why': '열린 새 프로젝트 창이 뒤 화면을 덮는 것은 의도한 겹침'},
       {'rule': 'contrast', 'selector': ':not(.pop, .pop *)', 'why': '열린 창의 그림자가 덮은 뒤 화면 글자'})
MODAL = ({'rule': 'overlap', 'selector': ':not(.modal, .modal *)', 'why': '열린 종류 편집 창이 뒤 화면을 덮는 것은 의도한 겹침'},
         {'rule': 'contrast', 'selector': ':not(.modal, .modal *)', 'why': '열린 창의 바탕막이 덮은 뒤 화면 글자'})
SCROLLED = ({'rule': 'overlap', 'selector': '.kind-row, .kind-row *, .kind-add, .kind-add *', 'why': '창을 내리면 종류 줄이 고정된 제목과 단추 줄 밑으로 지나가는 것은 의도한 겹침'},)
FAILED = ({'rule': 'console-error', 'selector': 'console', 'why': '실패 응답을 일부러 만든 상태'},)
ACTIVE_JS = 'el => el === document.activeElement'
NO_OVERFLOW_JS = '() => document.documentElement.scrollWidth <= innerWidth'
FRAME_JS = '''(dialog) => {
  const box = (el) => el && el.getBoundingClientRect();
  const d = box(dialog), head = box(dialog.querySelector('.modal-head')), foot = box(dialog.querySelector('.modal-foot'));
  const save = box([...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === '저장'));
  const note = box(dialog.querySelector('[role=alert]'));
  return { head: head.top >= d.top - 0.5 && head.bottom <= d.bottom + 0.5, save: save.top >= d.top && save.bottom <= d.bottom - 1 && save.bottom <= innerHeight,
    below: Math.round(d.bottom - save.bottom), beside: Math.round(d.right - save.right),
    note: note ? note.top >= head.bottom - 0.5 && note.bottom <= foot.top + 0.5 : null };
}'''
LIST_JS = '''(list) => {
  const r = list.getBoundingClientRect(), foot = list.closest('dialog').querySelector('.modal-foot').getBoundingClientRect();
  const points = [[r.left + r.width / 2, r.top + 6], [r.left + r.width / 2, r.bottom - 6], [r.left + 8, r.top + r.height / 2], [r.right - 8, r.top + r.height / 2]];
  return { inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
    shown: points.every(([x, y]) => list.contains(document.elementFromPoint(x, y))),
    foot: r.left < foot.right && r.right > foot.left && r.top < foot.bottom - 0.5 && r.bottom > foot.top + 0.5,
    rect: [Math.round(r.top), Math.round(r.bottom)], footTop: Math.round(foot.top) };
}'''
FITS_JS = '''(dialog) => ({ dialog: dialog.scrollWidth - dialog.clientWidth,
  outside: [...dialog.querySelectorAll('input, button, .section-label, .meta')].filter((el) => { const r = el.getBoundingClientRect(), d = dialog.getBoundingClientRect(); return r.width > 0 && (r.left < d.left - 0.5 || r.right > d.right + 0.5); }).map((el) => el.getAttribute('aria-label') || el.textContent),
  cut: [...dialog.querySelectorAll('input')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.value) })'''


class Site:
    def __init__(self, probe):
        self.server = ServerProcess()
        probe.servers.append(self.server)
        self.category = self.server.call('POST', '/api/categories', {'name': '시험 대분류'})

    def project(self, title, kind):
        return self.server.call('POST', '/api/projects', {'category_id': self.category['id'], 'kind': kind, 'title': title})

    def kinds(self):
        return self.server.call('GET', '/api/project-kinds')

    def open(self, page, ctx):
        page.set_viewport_size({'width': ctx['width'], 'height': HEIGHTS[ctx['width']]})
        page.set_default_timeout(10000)
        page.goto(self.server.url + '/')
        page.get_by_role('radiogroup', name='종류').get_by_role('radio').nth(1).wait_for()


def shot(page, ctx, name):
    page.screenshot(path=str(ctx['out'] / f'{name}-{ctx["width"]}.png'))


def filter_names(page):
    radios = page.get_by_role('radiogroup', name='종류').get_by_role('radio').all()
    return [re.sub(r'\d+$', '', radio.inner_text().strip()).strip() if i == 0 else radio.inner_text().strip() for i, radio in enumerate(radios)]


def open_popover(page):
    page.get_by_role('button', name='새 프로젝트').click()
    pop = page.get_by_role('dialog', name='새 프로젝트')
    pop.wait_for()
    return pop


def pop_names(pop):
    return [radio.get_attribute('aria-label') for radio in pop.get_by_role('radio').all()]


def open_modal(page):
    opener = page.get_by_role('button', name=OPEN, exact=True)
    opener.click()
    dialog = page.get_by_role('dialog', name=TITLE)
    dialog.wait_for()
    return opener, dialog


def row(dialog, at):
    return dialog.locator('.kind-row').nth(at)


def name_box(dialog, at):
    return row(dialog, at).get_by_role('textbox', name='이름')


def row_names(dialog):
    return [box.input_value() for box in dialog.get_by_role('textbox', name='이름').all()]


def remove_button(dialog, at):
    return row(dialog, at).get_by_role('button', name='지우기')


def save_button(dialog):
    return dialog.get_by_role('button', name='저장')


def create_and_open(page, site, title, kind):
    pop = open_popover(page)
    pop.get_by_role('radio', name=kind, exact=True).click()
    pop.get_by_role('textbox', name='프로젝트 이름').fill(title)
    pop.get_by_role('button', name='만들기').click()
    page.locator('.pcard', has_text=title).get_by_role('link', name=title).click()
    page.locator('.ed-title', has_text=title).wait_for()


def check_shorts_editor(page, what):
    page.locator('main.ed.short:not([aria-busy]) .vstage').wait_for()
    check(page.locator('.tl-canvas').count() == 0, f'{what}: 숏츠 편집기가 아닙니다')


def check_long_editor(page, what):
    page.locator('.tl-canvas').wait_for()
    check(page.locator('.vstage').count() == 0, f'{what}: 일반 편집기가 아닙니다')


def check_fits(page, dialog, what):
    info = dialog.evaluate(FITS_JS)
    check(page.evaluate(NO_OVERFLOW_JS) and info['dialog'] <= 1, f'{what}: 가로 넘침이 있습니다 {info}')
    check(not info['outside'], f'{what}: 창 밖으로 나간 것이 있습니다 {info["outside"]}')
    check(not info['cut'], f'{what}: 칸에서 잘리는 값이 있습니다 {info["cut"]}')


def p1_create(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    check(filter_names(page) == ['전체', '롱폼', '숏츠'], f'필터 줄이 다릅니다: {filter_names(page)}')
    pop = open_popover(page)
    check(pop_names(pop) == ['롱폼', '숏츠'], f'새 프로젝트 종류가 다릅니다: {pop_names(pop)}')
    check(not any(word in pop.inner_text() for word in ('트레일러', '게임 숏츠')), '새 프로젝트 창에 옛 종류 이름이 남아 있습니다')
    check(pop.get_by_role('radio', name='롱폼').get_attribute('aria-checked') == 'true', '새 프로젝트 기본 종류가 첫 종류가 아닙니다')
    shot(page, ctx, 'popover-two-kinds')
    page.keyboard.press('Escape')
    create_and_open(page, site, '세로 하나', '숏츠')
    check_shorts_editor(page, '숏츠 프로젝트')
    page.goto(site.server.url + '/')
    page.locator('.pcard').first.wait_for()
    create_and_open(page, site, '가로 하나', '롱폼')
    check_long_editor(page, '롱폼 프로젝트')
    page.goto(site.server.url + '/')
    page.locator('.pcard').first.wait_for()


def p2_edit(probe, page, ctx):
    site = Site(probe)
    site.project('먼저 만든 본편', 'longform')
    site.open(page, ctx)
    opener, dialog = open_modal(page)
    check(save_button(dialog).is_disabled(), '바뀐 것이 없는데 저장이 켜져 있습니다')
    name_box(dialog, 0).fill('본편 영상')
    dialog.get_by_role('button', name='종류 추가').click()
    added = name_box(dialog, 2)
    check(added.evaluate(ACTIVE_JS), '종류 추가 뒤 새 이름 칸에 초점이 없습니다')
    check(save_button(dialog).is_disabled(), '빈 이름인데 저장이 켜져 있습니다')
    added.fill('본편 영상')
    check(save_button(dialog).is_disabled() and dialog.get_by_text('이름이 겹쳐요').count() == 1, '같은 이름을 막지 않습니다')
    added.fill('세로 4:5')
    height = row(dialog, 2).get_by_role('textbox', name='세로')
    height.fill('1351')
    check(save_button(dialog).is_disabled(), '홀수 크기인데 저장이 켜져 있습니다')
    height.fill('1350')
    row(dialog, 2).get_by_role('textbox', name='가로').fill('1080')
    remove_button(dialog, 1).click()
    check(row_names(dialog) == ['본편 영상', '세로 4:5'], f'지운 뒤 줄이 다릅니다: {row_names(dialog)}')
    shot(page, ctx, 'modal-edit')
    save_button(dialog).click()
    dialog.wait_for(state='detached')
    check(filter_names(page) == ['전체', '본편 영상', '세로 4:5'], f'저장 뒤 필터 줄이 다릅니다: {filter_names(page)}')
    check('본편 영상' in page.locator('.pcard', has_text='먼저 만든 본편').inner_text(), '저장 뒤 프로젝트 카드의 종류 이름이 그대로입니다')
    check([kind['name'] for kind in site.kinds()] == ['본편 영상', '세로 4:5'], '서버 목록이 다릅니다')
    pop = open_popover(page)
    check(pop_names(pop) == ['본편 영상', '세로 4:5'], f'저장 뒤 새 프로젝트 종류가 다릅니다: {pop_names(pop)}')
    page.keyboard.press('Escape')
    create_and_open(page, site, '더한 세로 종류', '세로 4:5')
    check_shorts_editor(page, '더한 세로 종류 프로젝트')
    shot(page, ctx, 'added-vertical-editor')


def p3_used_cancel(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    _, dialog = open_modal(page)
    remove_button(dialog, 1).click()
    check(remove_button(dialog, 0).is_disabled(), '하나만 남은 종류의 지우기가 켜져 있습니다')
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')
    site.project('세로를 쓰는 프로젝트', 'shorts')
    site.open(page, ctx)
    before = site.kinds()
    for how in ('취소', 'Esc'):
        opener, dialog = open_modal(page)
        check(remove_button(dialog, 1).is_disabled(), '쓰는 종류의 지우기 단추가 켜져 있습니다')
        check(remove_button(dialog, 0).is_enabled(), '안 쓰는 종류의 지우기 단추가 꺼져 있습니다')
        check('프로젝트 1' in row(dialog, 1).inner_text(), '쓰는 프로젝트 수가 보이지 않습니다')
        name_box(dialog, 0).fill('버릴 이름')
        if how == '취소':
            dialog.get_by_role('button', name='취소').click()
        else:
            page.keyboard.press('Escape')
        dialog.wait_for(state='detached')
        check(opener.evaluate(ACTIVE_JS), f'{how} 뒤 초점이 종류 편집 단추에 없습니다')
        check(site.kinds() == before and filter_names(page) == ['전체', '롱폼', '숏츠'], f'{how}가 목록을 바꿨습니다')
    _, dialog = open_modal(page)
    check(row_names(dialog) == ['롱폼', '숏츠'], f'버린 초안이 남아 있습니다: {row_names(dialog)}')


def p4_save_error(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    opener, dialog = open_modal(page)
    name_box(dialog, 0).fill('본편 영상')
    page.route(KINDS_URL, lambda route: route.fulfill(status=500, content_type='application/json', body='{}') if route.request.method == 'PUT' else route.continue_())
    save_button(dialog).click()
    dialog.get_by_role('alert').filter(has_text='저장하지 못했어요').wait_for()
    check(name_box(dialog, 0).input_value() == '본편 영상' and save_button(dialog).is_enabled(), '실패 뒤 다시 저장할 수 없습니다')
    check_fits(page, dialog, f'저장 실패 {ctx["width"]}')
    shot(page, ctx, 'modal-save-failed')
    page.unroute(KINDS_URL)
    save_button(dialog).click()
    dialog.wait_for(state='detached')
    check(site.kinds()[0]['name'] == '본편 영상' and opener.evaluate(ACTIVE_JS), '다시 저장이 반영되지 않았습니다')


def p4_long_names(probe, page, ctx):
    site = Site(probe)
    check(all(len(name) <= 20 for name in LONG_NAMES), '시험 전제: 20자를 넘는 이름이 있습니다')
    names = [name.ljust(20, '요') for name in LONG_NAMES]
    base = site.kinds()[0]['sequence']
    site.server.call('PUT', '/api/project-kinds', {'kinds': [{'name': name, 'sequence': base} for name in names]})
    site.project('긴 이름 종류를 쓰는 프로젝트', names[0])
    site.open(page, ctx)
    check_chips(page.get_by_role('radiogroup', name='종류'), f'필터 줄 {ctx["width"]}')
    check(page.evaluate(NO_OVERFLOW_JS), f'{ctx["width"]}: 목록 화면에 가로 넘침이 있습니다')
    shot(page, ctx, 'filter-long-names')
    pop = open_popover(page)
    check(pop.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), f'{ctx["width"]}: 새 프로젝트 창에 가로 넘침이 있습니다')
    page.keyboard.press('Escape')
    _, dialog = open_modal(page)
    check(row_names(dialog) == names, f'긴 이름 줄이 다릅니다: {row_names(dialog)}')
    check_fits(page, dialog, f'긴 이름 {ctx["width"]}')


def failing_save(page, puts):
    def answer(route):
        if route.request.method != 'PUT':
            return route.continue_()
        puts.append(1)
        return route.fulfill(status=500, content_type='application/json', body='{}')
    page.route(KINDS_URL, answer)


def p5_retry(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    opener, dialog = open_modal(page)
    puts = []
    failing_save(page, puts)
    name_box(dialog, 0).fill('본편 영상')
    name_box(dialog, 0).press('Enter')
    dialog.get_by_role('alert').wait_for()
    check(save_button(dialog).evaluate(ACTIVE_JS), f'저장 실패 뒤 초점이 「저장」에 없습니다: {page.evaluate("() => document.activeElement.outerHTML.slice(0, 80)")}')
    with page.expect_response(lambda response: response.request.method == 'PUT'):
        page.keyboard.press('Enter')
    dialog.get_by_role('alert').wait_for()
    check(len(puts) == 2, f'Enter 한 번으로 다시 저장되지 않습니다: PUT {len(puts)}번')
    page.unroute(KINDS_URL)
    page.keyboard.press('Enter')
    dialog.wait_for(state='detached')
    check(opener.evaluate(ACTIVE_JS), '저장 뒤 초점이 종류 편집 단추에 없습니다')


def check_frame(dialog, what):
    info = dialog.evaluate(FRAME_JS)
    check(info['head'] and info['save'], f'{what}: 제목이나 단추 줄이 창 보이는 영역 밖입니다 {info}')
    check(abs(info['below'] - info['beside']) <= 1, f'{what}: 단추 아래 여백이 옆 여백과 다릅니다 {info}')
    check(info['note'] is not False, f'{what}: 실패 안내가 제목과 단추 줄 사이에 다 보이지 않습니다 {info}')


def p5_frame(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    _, dialog = open_modal(page)
    check_frame(dialog, f'{ctx["width"]} 두 줄')
    if ctx['width'] == 1440:
        for index in range(14):
            dialog.get_by_role('button', name='종류 추가').click()
            dialog.get_by_role('textbox', name='이름').last.fill(f'더한 종류 {index + 1}')
        for where in ('0', 'd.scrollHeight / 2', 'd.scrollHeight'):
            dialog.evaluate(f'(d) => {{ d.scrollTop = {where}; }}')
            check_frame(dialog, f'16줄 scrollTop {where}')
        dialog.evaluate('(d) => { d.scrollTop = 0; }')
    shot(page, ctx, 'modal-frame')
    failing_save(page, [])
    name_box(dialog, 0).fill('본편 영상')
    save_button(dialog).click()
    dialog.get_by_role('alert').wait_for()
    page.wait_for_timeout(200)
    check_frame(dialog, f'{ctx["width"]} 저장 실패')
    shot(page, ctx, 'modal-frame-failed')


def p5_outside(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    below = (ctx['width'] // 2, HEIGHTS[ctx['width']] - 6)
    _, dialog = open_modal(page)
    page.mouse.click(*below)
    dialog.wait_for(state='detached')
    _, dialog = open_modal(page)
    name_box(dialog, 0).fill('고치던 이름')
    dialog.get_by_role('button', name='종류 추가').click()
    page.mouse.click(*below)
    page.wait_for_timeout(300)
    check(dialog.count() == 1 and row_names(dialog) == ['고치던 이름', '숏츠', ''], '바탕막을 누르자 고치던 것이 사라졌습니다')
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')


def p5_picker(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    _, dialog = open_modal(page)
    for at in (0, 1):
        for label in ('편집 프레임', '출력 프레임'):
            what = f'{ctx["width"]} {at + 1}번째 줄 {label}'
            button = row(dialog, at).get_by_role('button', name=re.compile(f'^{label}'))
            button.evaluate('(el) => el.scrollIntoView({ block: "center" })')
            before = dialog.evaluate('(d) => d.scrollTop')
            button.click()
            listbox = dialog.get_by_role('listbox', name=label)
            listbox.wait_for()
            page.wait_for_timeout(150)
            check(dialog.evaluate('(d) => d.scrollTop') == before, f'{what}: 목록을 열자 창이 {before}에서 {dialog.evaluate("(d) => d.scrollTop")}로 밀립니다')
            info = listbox.evaluate(LIST_JS)
            check(info['inside'] and info['shown'] and not info['foot'], f'{what}: 펼친 목록이 가리거나 단추 줄과 겹칩니다 {info}')
            if at == 1 and label == '편집 프레임':
                shot(page, ctx, 'modal-picker-last')
            page.keyboard.press('Escape')
            check(dialog.evaluate('(d) => d.scrollTop') == before and button.evaluate(ACTIVE_JS), f'{what}: 닫은 뒤 창이 튀거나 초점이 다릅니다')


def p5_card(probe, page, ctx):
    site = Site(probe)
    project = site.project('먼저 만든 본편', 'longform')
    longform, shorts = site.kinds()
    changed = {'w': 3840, 'h': 2160, 'fps': {'num': 50, 'den': 1}, 'out_fps': {'num': 25, 'den': 1}}
    site.server.call('PUT', '/api/project-kinds', {'kinds': [{'id': longform['id'], 'name': longform['name'], 'sequence': changed},
                                                          {key: shorts[key] for key in ('id', 'name', 'sequence')}]})
    site.open(page, ctx)
    meta = page.locator('.pcard', has_text='먼저 만든 본편').locator('.meta').inner_text()
    check('1920×1080' in meta and '59.94' in meta and '3840' not in meta, f'카드 메타줄이 문서 값이 아닙니다: {meta}')
    shot(page, ctx, 'card-document-values')
    page.goto(f'{site.server.url}/p/{project["id"]}/import')
    badge = page.locator('.imp .kind-badge')
    badge.wait_for()
    check('1920×1080' in badge.inner_text() and '59.94' in badge.inner_text(), f'.prproj 머리가 문서 값이 아닙니다: {badge.inner_text()}')
    shot(page, ctx, 'prproj-head')


def focus_14(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    opener, dialog = open_modal(page)
    check(name_box(dialog, 0).evaluate(ACTIVE_JS), '창을 열었는데 첫 이름 칸에 초점이 없습니다')
    dialog.get_by_role('button', name='종류 추가').click()
    check(name_box(dialog, 2).evaluate(ACTIVE_JS), '추가 뒤 새 이름 칸에 초점이 없습니다')
    remove_button(dialog, 2).click()
    check(name_box(dialog, 1).evaluate(ACTIVE_JS), '지운 뒤 앞 줄 이름 칸에 초점이 없습니다')
    remove_button(dialog, 0).click()
    check(name_box(dialog, 0).evaluate(ACTIVE_JS), '첫 줄을 지운 뒤 남은 줄에 초점이 없습니다')
    save_button(dialog).click()
    dialog.wait_for(state='detached')
    check(opener.evaluate(ACTIVE_JS), '저장 뒤 초점이 종류 편집 단추에 없습니다')


def tab_esc_15(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    opener = page.get_by_role('button', name=OPEN, exact=True)
    opener.focus()
    page.keyboard.press('Enter')
    dialog = page.get_by_role('dialog', name=TITLE)
    dialog.wait_for()
    first = row(dialog, 0)
    order = [first.get_by_role('textbox', name='가로'), first.get_by_role('textbox', name='세로'), first.get_by_role('button', name=re.compile('^편집 프레임')),
             first.get_by_role('button', name=re.compile('^출력 프레임')), first.get_by_role('button', name='지우기'), name_box(dialog, 1)]
    for target in order:
        page.keyboard.press('Tab')
        check(target.evaluate(ACTIVE_JS), f'Tab 순서가 읽는 순서와 다릅니다: {page.evaluate("() => document.activeElement.outerHTML.slice(0, 120)")}')
    picker = first.get_by_role('button', name=re.compile('^출력 프레임'))
    picker.focus()
    page.keyboard.press('Enter')
    listbox = dialog.get_by_role('listbox', name='출력 프레임')
    listbox.wait_for()
    check(listbox.get_by_role('option').all_inner_texts() == ['59.94', '29.97'], f'출력 프레임 선택지가 다릅니다: {listbox.get_by_role("option").all_inner_texts()}')
    page.keyboard.press('Escape')
    check(listbox.count() == 0 and dialog.is_visible() and picker.evaluate(ACTIVE_JS), 'Esc가 펼친 목록만 닫지 않습니다')
    page.keyboard.press('Escape')
    dialog.wait_for(state='detached')
    check(opener.evaluate(ACTIVE_JS), 'Esc 뒤 초점이 종류 편집 단추에 없습니다')


def resize_18(probe, page, ctx):
    site = Site(probe)
    site.open(page, ctx)
    _, dialog = open_modal(page)
    name_box(dialog, 0).fill('쓰는 중인 이름')
    row(dialog, 0).get_by_role('button', name=re.compile('^편집 프레임')).click()
    dialog.get_by_role('listbox', name='편집 프레임').wait_for()
    for width, height in ((360, 740), (1100, 800), (1440, 900)):
        page.set_viewport_size({'width': width, 'height': height})
        page.wait_for_timeout(300)
        check(dialog.get_by_role('listbox').count() == 0, f'{width}: 펼친 목록이 남아 있습니다')
        check(name_box(dialog, 0).input_value() == '쓰는 중인 이름', f'{width}: 쓰던 이름이 사라졌습니다')
        check_fits(page, dialog, f'창 크기 {width}')
        shot(page, ctx, f'modal-resized-{width}')


def loading_13(probe, page, ctx):
    site = Site(probe)
    page.set_viewport_size({'width': ctx['width'], 'height': HEIGHTS[ctx['width']]})
    held = []
    page.route(KINDS_URL, lambda route: held.append(route))
    page.goto(site.server.url + '/')
    page.locator('.proj-bar .seg .skeleton').first.wait_for()
    check(page.get_by_role('button', name=OPEN, exact=True).is_disabled(), '불러오는 중에 종류 편집이 눌립니다')
    page.wait_for_timeout(300)
    top = page.locator('.proj-scroll').bounding_box()['y']
    shot(page, ctx, 'kinds-loading')
    for route in held:
        route.continue_()
    page.get_by_role('radiogroup', name='종류').get_by_role('radio').nth(1).wait_for()
    check(abs(page.locator('.proj-scroll').bounding_box()['y'] - top) <= 1, '종류를 불러온 뒤 목록이 튑니다')


def load_error_17(probe, page, ctx):
    site = Site(probe)
    page.route(KINDS_URL, json_route(500, {'error': 'boom'}))
    page.set_viewport_size({'width': ctx['width'], 'height': HEIGHTS[ctx['width']]})
    page.goto(site.server.url + '/')
    page.get_by_role('alert').filter(has_text='프로젝트 목록을 불러오지 못했어요').wait_for()
    check(page.locator('.proj-bar .kind-bone').count() == 0, '읽기에 실패했는데 필터 줄 뼈대가 남아 있습니다')
    shot(page, ctx, 'kinds-load-error')
    page.unroute(KINDS_URL)
    page.get_by_role('button', name='다시 시도').click()
    page.get_by_role('radiogroup', name='종류').get_by_role('radio').nth(1).wait_for()


def scenario(probe):
    probe.context_options(locale='ko-KR', reduced_motion='reduce')
    for name, fn, widths, allow in [
        ('p1-create', p1_create, WIDTHS, ()), ('p2-edit', p2_edit, WIDTHS, ()), ('p3-used-cancel', p3_used_cancel, WIDTHS, MODAL),
        ('p4-error-17', p4_save_error, WIDTHS, FAILED), ('p4-narrow-16', p4_long_names, [1440, 1100, 360], MODAL),
        ('focus-14', focus_14, WIDTHS, ()), ('tab-esc-15', tab_esc_15, WIDTHS, ()), ('resize-18', resize_18, [1440], MODAL),
        ('loading-13', loading_13, WIDTHS, ()), ('p5-load-error-17', load_error_17, WIDTHS, FAILED),
        ('p5-retry', p5_retry, WIDTHS, FAILED), ('p5-frame', p5_frame, WIDTHS, MODAL + SCROLLED + FAILED), ('p5-outside', p5_outside, WIDTHS, MODAL),
        ('p5-picker', p5_picker, WIDTHS, MODAL + SCROLLED), ('p5-card', p5_card, WIDTHS, ()),
    ]:
        probe.state(name, lambda page, ctx, fn=fn: fn(probe, page, ctx), widths=widths, themes=THEMES, allow=allow)
