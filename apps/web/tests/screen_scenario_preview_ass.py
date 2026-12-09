import io
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))

import probe_library as library  # noqa: E402
import probe_shorts as shorts  # noqa: E402
from probe_ink import look  # noqa: E402
from probe_media import Seed  # noqa: E402
from probe_shorts_seed import Shorts  # noqa: E402
from probe_support import ROOT, ServerProcess, check  # noqa: E402

BUNDLED = ROOT / 'worker/tempest_worker/fonts'
SCENES = (
    ('c2246', 20, ()),
    ('c1990', 1150, ('Cafe24Ssurround.ttf', 'Pretendard-Black.otf', 'Pretendard-ExtraBold.otf')),
)
WIDTHS = [1440, 360]
BACKGROUND = (106, 106, 106)
SCALE = 4
MIN_IOU = 0.97
SLACK = 3
MIN_YELLOW = 300
CROWDED_LANES = ({'rule': 'overlap', 'selector': '.stl .clip, .stl .clip *', 'why': '가져온 ASS의 자막 수십 개가 짧은 타임라인 줄에 빽빽이 놓여 겹치는 것은 시험 문서의 성질이고 미리보기 대조와 무관'},
                {'rule': 'contrast', 'selector': '.stl .clip, .stl .clip *', 'why': '빽빽이 겹친 자막 막대 위 글자 대비는 미리보기 대조와 무관'})
HIDE_LAYERS = '''
.vstage :is(video, .pv-video, .pv-still, .pv-slate, .pv-frame, .pv-gap, .pv-feedback, .knob, .center-h, .vempty, .ui-hide) { visibility: hidden !important; }
.vstage, .vstage .pv-stage { background: rgb(106, 106, 106) !important; border-radius: 0 !important; }
'''


def fixtures():
    value = os.environ.get('TEMPEST_PREVIEW_ASS_FIXTURES')
    if not value:
        raise RuntimeError('TEMPEST_PREVIEW_ASS_FIXTURES 환경변수에 시험 자료 폴더를 지정해야 합니다(logs/proj/<c2246|c1990>_export.ass와 work/prev_fontdir/c1990/ 글꼴이 든 폴더)')
    return Path(value)


def fetch_text(server, path):
    with urllib.request.urlopen(urllib.request.Request(f'{server.url}{path}', headers=server.headers), timeout=60) as response:
        return response.read().decode('utf-8')


def ink(image):
    pixels = np.asarray(image.convert('RGB')).astype(int)
    return np.abs(pixels - np.array(BACKGROUND)).sum(axis=2) > 30


def overlap(first, second):
    return int((first & second).sum()) / max(int((first | second).sum()), 1)


def yellow(image):
    r, g, b = (np.asarray(image.convert('RGB')).astype(int)[..., i] for i in range(3))
    return int(((r > 200) & (g > 150) & (b < 110)).sum())


def render_frame(ass_path, fonts, width, height, frame, fps, out):
    fonts_dir = out.parent / f'{out.stem}-fonts'
    fonts_dir.mkdir(parents=True, exist_ok=True)
    for source in fonts:
        link = fonts_dir / source.name
        if not link.exists():
            link.symlink_to(source)
    time = frame / fps + 0.001
    background = 'color=c=0x{:02x}{:02x}{:02x}:s={}x{}:r={}:d={}'.format(*BACKGROUND, width, height, fps, time + 1)
    result = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', background, '-vf', f'setpts=PTS,ass=filename={ass_path}:fontsdir={fonts_dir}',
                             '-ss', f'{time:.3f}', '-frames:v', '1', str(out)], capture_output=True, text=True)
    check(result.returncode == 0 and out.exists(), f'ffmpeg ass 렌더가 실패했습니다: {result.stderr[:300]}')
    return Image.open(out).convert('RGB')


def seek(page, frame):
    ruler = page.locator('.stl .lane.ruler')
    box = ruler.bounding_box()
    page.mouse.move(box['x'] + box['width'] * 0.5, box['y'] + box['height'] / 2)
    page.mouse.down()
    page.mouse.up()
    for _ in range(120):
        current = int(page.locator('.pv-stage').get_attribute('data-frame'))
        gap = frame - current
        if gap == 0:
            return
        key = 'Shift+ArrowRight' if gap >= 10 else 'Shift+ArrowLeft' if gap <= -10 else 'ArrowRight' if gap > 0 else 'ArrowLeft'
        page.keyboard.press(key)
        page.wait_for_function('(before) => document.querySelector(".pv-stage").dataset.frame !== before', arg=str(current), timeout=3000)
    raise AssertionError(f'{frame}프레임으로 재생 헤드를 옮기지 못했습니다')


CANVAS_RECT_JS = '''() => { const r = document.querySelector('.vstage .pv-text canvas').getBoundingClientRect(); return [r.left + scrollX, r.top + scrollY, r.width, r.height]; }'''


def canvas_pixels(page):
    left, top, width, height = (round(value * SCALE) for value in page.evaluate(CANVAS_RECT_JS))
    page_image = Image.open(io.BytesIO(page.screenshot(full_page=True))).convert('RGB')
    return page_image.crop((left, top, left + width, top + height))


def stable(page):
    last = None
    for _ in range(60):
        shot = canvas_pixels(page)
        now = ink(shot)
        if now.any() and last is not None and np.array_equal(now, last):
            return shot
        last = now
        page.wait_for_timeout(500)
    return canvas_pixels(page)


def measure_preview(env, page, ctx, target, frame):
    context = page.context.browser.new_context(viewport={'width': ctx['width'], 'height': 1000}, device_scale_factor=SCALE, locale='ko-KR', reduced_motion='reduce', color_scheme='dark')
    try:
        window = context.new_page()
        shorts.open_shorts(env, window, target)
        seek(window, frame)
        window.locator(f'.vstage .pv-text[data-drawn-frame="{frame}"]').wait_for(timeout=30000)
        window.add_style_tag(content=HIDE_LAYERS)
        return stable(window)
    finally:
        context.close()


def compare(env, page, ctx, name, frame, project_fonts):
    target = Shorts(env).project(ctx, f'미리보기 대조 {name}', cues=False)
    for font in project_fonts:
        env.seed.media(target, font, data=(fixtures() / 'work/prev_fontdir/c1990' / font).read_bytes())
    version = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['version']
    env.dev.call('POST', f'/api/projects/{target["id"]}/texts/import_ass', {'lang': 'KO', 'ass': (fixtures() / f'logs/proj/{name}_export.ass').read_text(encoding='utf-8'), 'base_version': version})
    exported = fetch_text(env.dev, f'/api/projects/{target["id"]}/texts/KO/ass')
    doc = env.dev.call('GET', f'/api/projects/{target["id"]}/doc')['doc']
    width, height, fps = doc['sequence']['w'], doc['sequence']['h'], doc['sequence']['fps']['num'] / doc['sequence']['fps']['den']
    preview = measure_preview(env, page, ctx, target, frame)
    out = ctx['out']
    ass_path = out / f'preview-{name}-{ctx["width"]}.ass'
    ass_path.write_text(exported, encoding='utf-8')
    fonts = [*sorted(BUNDLED.glob('*.ttf')), *(fixtures() / 'work/prev_fontdir/c1990' / font for font in project_fonts)]
    render = render_frame(ass_path, fonts, width, height, frame, fps, out / f'preview-{name}-{ctx["width"]}-render.png').resize(preview.size, Image.LANCZOS)
    preview.save(out / f'preview-{name}-{ctx["width"]}-preview.png')
    mask_render, mask_preview = ink(render), ink(preview)
    iou = max(overlap(mask_render, np.roll(mask_preview, (dy, dx), axis=(0, 1))) for dy in range(-SLACK, SLACK + 1) for dx in range(-SLACK, SLACK + 1))
    side = Image.new('RGB', (render.width * 2 + 16, render.height), (255, 255, 255))
    side.paste(render, (0, 0))
    side.paste(preview, (render.width + 16, 0))
    side.save(out / f'preview-{name}-{ctx["width"]}-side-by-side.png')
    yellows = (yellow(render), yellow(preview))
    print(f'{name} f{frame} {ctx["width"]}px: IoU {iou:.3f}, 렌더 잉크 {int(mask_render.sum())}, 미리보기 잉크 {int(mask_preview.sum())}, 노랑 렌더 {yellows[0]} 미리보기 {yellows[1]}')
    shorts.open_shorts(env, page, target)
    seek(page, frame)
    page.locator(f'.vstage .pv-text[data-drawn-frame="{frame}"]').wait_for(timeout=30000)
    shown = look(page, wait=False)
    check(shown is not None and shown.bands, f'{name}: 그린 프레임 표시가 있는데 편집기 화면의 영상 틀에 자막이 없습니다')
    check(yellows[0] >= MIN_YELLOW, f'{name}: 렌더 쪽에 노란 글자 영역이 없습니다({yellows[0]})')
    check(yellows[1] >= MIN_YELLOW, f'{name}: 미리보기에 노란 글자 영역이 없습니다({yellows[1]}, 렌더 {yellows[0]})')
    check(iou >= MIN_IOU, f'{name} f{frame}: 미리보기와 렌더의 글자 잉크 겹침이 {iou:.3f}로 {MIN_IOU}에 못 미칩니다')


def scenario(probe):
    fixtures()
    server = ServerProcess()
    google = ServerProcess('google', server)
    probe.servers.extend([google, server])
    env = library.Env(server, google, Seed(server, google), probe.servers)
    probe.context_options(locale='ko-KR', reduced_motion='reduce')
    for name, frame, project_fonts in SCENES:
        probe.state(f'preview-ass-{name}', lambda page, ctx, name=name, frame=frame, project_fonts=project_fonts: compare(env, page, ctx, name, frame, project_fonts),
                    widths=WIDTHS, themes=['dark'], allow=CROWDED_LANES)
