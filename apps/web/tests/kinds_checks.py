import io

from PIL import Image
from probe_support import check, distinct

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
BAND_JS = '''([d, el, where]) => {
  const band = () => d.querySelector(where === 'head' ? '.modal-head' : '.modal-foot').getBoundingClientRect();
  const r = el.getBoundingClientRect(), edge = where === 'head' ? band().bottom : band().top;
  d.scrollTop += r.top + r.height / 2 - edge;
  const a = el.getBoundingClientRect(), b = band(), box = d.getBoundingClientRect();
  return { el: [a.left, a.top, a.right, a.bottom], band: [b.top, b.bottom], straddles: a.top < (where === 'head' ? b.bottom : b.top) && a.bottom > (where === 'head' ? b.bottom : b.top),
    blank: [box.left + 8, box.top + box.height / 2] };
}'''
BADGE_JS = '''(b) => {
  const r = b.getBoundingClientRect(), bar = b.closest('.ed-bar'), cs = getComputedStyle(bar), name = b.querySelector('.ell');
  const texts = [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => { const range = document.createRange(); range.selectNodeContents(n); const t = range.getBoundingClientRect();
    return { text: n.textContent, shown: t.left >= r.left - 0.5 && t.right <= Math.min(r.right, innerWidth) + 0.5 }; });
  return { right: Math.round(r.right), inner: Math.round(bar.getBoundingClientRect().right - parseFloat(cs.paddingRight)), scroll: document.documentElement.scrollWidth, width: innerWidth,
    lines: b.getClientRects().length, texts, name: name && { text: name.textContent, cut: name.scrollWidth > name.clientWidth + 1, ellipsis: getComputedStyle(name).textOverflow } };
}'''
FITS_JS = '''(dialog) => ({ dialog: dialog.scrollWidth - dialog.clientWidth,
  outside: [...dialog.querySelectorAll('input, button, .section-label, .meta')].filter((el) => { const r = el.getBoundingClientRect(), d = dialog.getBoundingClientRect(); return r.width > 0 && (r.left < d.left - 0.5 || r.right > d.right + 0.5); }).map((el) => el.getAttribute('aria-label') || el.textContent),
  cut: [...dialog.querySelectorAll('input')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.value) })'''


def check_fits(page, dialog, what):
    info = dialog.evaluate(FITS_JS)
    check(page.evaluate(NO_OVERFLOW_JS) and info['dialog'] <= 1, f'{what}: 가로 넘침이 있습니다 {info}')
    check(not info['outside'], f'{what}: 창 밖으로 나간 것이 있습니다 {info["outside"]}')
    check(not info['cut'], f'{what}: 칸에서 잘리는 값이 있습니다 {info["cut"]}')


def check_frame(dialog, what):
    info = dialog.evaluate(FRAME_JS)
    check(info['head'] and info['save'], f'{what}: 제목이나 단추 줄이 창 보이는 영역 밖입니다 {info}')
    check(abs(info['below'] - info['beside']) <= 1, f'{what}: 단추 아래 여백이 옆 여백과 다릅니다 {info}')
    check(info['note'] is not False, f'{what}: 실패 안내가 제목과 단추 줄 사이에 다 보이지 않습니다 {info}')


def check_ring(page, dialog, what, path):
    names = dialog.get_by_role('textbox', name='이름')
    for where, box in (('head', names.nth(1)), ('foot', names.last)):
        box.focus()
        info = page.evaluate(BAND_JS, [dialog.element_handle(), box.element_handle(), where])
        page.wait_for_timeout(120)
        check(info['straddles'], f'{what} {where}: 초점 칸이 고정 띠에 걸치지 않습니다 {info}')
        image = Image.open(io.BytesIO(page.screenshot(path=str(path(where)), animations='allow'))).convert('RGB')
        base = image.getpixel(tuple(round(v) for v in info['blank']))
        left, top, right, bottom = info['el']
        rows = range(round(max(info['band'][0], top - 4)), round(min(info['band'][1], bottom + 4)))
        leaks = [(x, y) for x in (round(left) - 2, round(right) + 1) for y in rows if distinct(image.getpixel((x, y)), base)]
        check(not leaks, f'{what} {where}: 고정 띠 옆으로 초점 테두리가 {len(leaks)}화소 비칩니다 {leaks[:4]}')
    dialog.evaluate('(d) => { d.scrollTop = 0; }')


def check_badge(badge, where, texts):
    info = badge.evaluate(BADGE_JS)
    shown = ''.join(t['text'] for t in info['texts'] if t['shown'])
    check(info['scroll'] == info['width'] and info['right'] <= info['inner'], f'{where}: 머리 줄 밖으로 넘칩니다 {info}')
    check(info['lines'] == 1 and all(text in shown for text in texts), f'{where}: 크기나 출력 프레임 글자가 다 보이지 않습니다 {info}')
    check(info['name'] is not None and (not info['name']['cut'] or info['name']['ellipsis'] == 'ellipsis'), f'{where}: 줄어든 이름이 말줄임으로 끝나지 않습니다 {info}')
