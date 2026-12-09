import io
import time
from dataclasses import dataclass

import numpy as np
from PIL import Image

CUES_JS = '() => (document.querySelector(".pv-text")?.dataset.cues ?? "").split(" ").filter(Boolean)'
DRAWN_JS = '''() => {
  const text = document.querySelector('.pv-text');
  const stage = document.querySelector('.pv-stage');
  if (!text || !stage) return false;
  const drawn = text.dataset.drawnFrame;
  return drawn === undefined ? !text.dataset.cues : drawn === stage.dataset.frame;
}'''
CANVAS_JS = '''() => {
  const canvas = document.querySelector('.pv-text canvas');
  if (!canvas) return null;
  canvas.scrollIntoView({ block: 'nearest' });
  const r = canvas.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}'''
SET_TEXT_VISIBILITY_JS = '(visibility) => document.querySelectorAll(".pv-text").forEach((el) => { el.style.visibility = visibility; })'
INSIDE_STAGE_JS = '''() => {
  const canvas = document.querySelector('.vstage .pv-text canvas');
  if (!canvas) return true;
  const c = canvas.getBoundingClientRect();
  const p = document.querySelector('.vstage').getBoundingClientRect();
  return c.left >= p.left - 1 && c.right <= p.right + 1 && c.top >= p.top - 1 && c.bottom <= p.bottom + 1;
}'''
INK_SUM = 30
BAND_GAP = 0.04
LINE_GAP = 1
YELLOW = (200, 150, 110)


def bands(mask, gap=None):
    height, width = mask.shape
    gap = max(3, round(height * BAND_GAP)) if gap is None else gap
    rows = np.flatnonzero(mask.any(axis=1))
    if rows.size == 0:
        return []
    cuts = np.flatnonzero(np.diff(rows) > gap)
    found = []
    for first, last in zip(np.r_[rows[0], rows[cuts + 1]], np.r_[rows[cuts], rows[-1]]):
        columns = np.flatnonzero(mask[first:last + 1].any(axis=0))
        found.append({'top': first / height, 'bottom': (last + 1) / height, 'left': columns[0] / width, 'right': (columns[-1] + 1) / width})
    return found


@dataclass
class Look:
    shown: np.ndarray
    hidden: np.ndarray

    @property
    def mask(self):
        return np.abs(self.shown - self.hidden).sum(axis=2) > INK_SUM

    @property
    def size(self):
        return self.mask.shape[::-1]

    @property
    def bands(self):
        return bands(self.mask)

    @property
    def lines(self):
        return len(bands(self.mask, LINE_GAP))

    @property
    def extent(self):
        found = self.bands
        if not found:
            return None
        return {side: (min if side in ('top', 'left') else max)(band[side] for band in found) for side in ('top', 'bottom', 'left', 'right')}

    @property
    def painted(self):
        extent = self.extent
        if extent is None:
            return 0.0
        height, width = self.mask.shape
        area = self.mask[round(extent['top'] * height):round(extent['bottom'] * height), round(extent['left'] * width):round(extent['right'] * width)]
        return float(area.mean())

    @property
    def opacity(self):
        shown, hidden = self.shown[..., 0], self.hidden[..., 0]
        usable = (hidden <= 200) & (shown > hidden)
        if not usable.any():
            return 0.0
        return float(((shown[usable] - hidden[usable]) / (255 - hidden[usable])).max())

    def count(self, rule):
        red, green, blue = (self.shown[..., i] for i in range(3))
        return int(rule(red, green, blue).sum())

    @property
    def yellow(self):
        return self.count(lambda r, g, b: (r > YELLOW[0]) & (g > YELLOW[1]) & (b < YELLOW[2]))


def cue_ids(page):
    return sorted(page.evaluate(CUES_JS))


def wait_cues(page, *wanted, seconds=15):
    page.wait_for_function('(wanted) => { const ids = (document.querySelector(".pv-text")?.dataset.cues ?? "").split(" "); return wanted.every((w) => ids.some((id) => id.startsWith(w))); }',
                           arg=list(wanted), timeout=seconds * 1000)


def wait_drawn(page, seconds=15):
    page.wait_for_function(DRAWN_JS, timeout=seconds * 1000)


def look(page, wait=True):
    if wait:
        wait_drawn(page)
    rect = page.evaluate(CANVAS_JS)
    if rect is None:
        return None
    grab = lambda: np.asarray(Image.open(io.BytesIO(page.screenshot(clip=rect))).convert('RGB')).astype(int)
    shown = grab()
    page.evaluate(SET_TEXT_VISIBILITY_JS, 'hidden')
    try:
        hidden = grab()
    finally:
        page.evaluate(SET_TEXT_VISIBILITY_JS, '')
    return Look(shown, hidden)


def ink(page, wait=True):
    seen = look(page, wait)
    return [] if seen is None else seen.bands


def wait_ink(page, ready=lambda seen: seen.bands, what='글자 잉크', seconds=15):
    deadline = time.time() + seconds
    while True:
        seen = look(page)
        if seen is not None and ready(seen):
            return seen
        if time.time() > deadline:
            raise AssertionError(f'{what}: {seconds}초 안에 기대한 모양이 그려지지 않았습니다')
        page.wait_for_timeout(200)


def shown(page, *wanted):
    if wanted:
        wait_cues(page, *wanted)
    return wait_ink(page).bands


def wait_changed(page, before, what):
    return wait_ink(page, lambda seen: seen.bands and not np.array_equal(seen.mask, before.mask) if seen.mask.shape == before.mask.shape else True, what)
