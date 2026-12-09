import json
import re
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from conftest import ffmpeg

pytestmark = pytest.mark.timeout(660)

FPS = 25
FONTS = Path(__file__).resolve().parents[1] / 'tempest_worker' / 'fonts'
MAGENTA = (255, 0, 255)
CYAN = (0, 255, 255)


def rational(value, den=1000):
    return {'num': round(value * den), 'den': den}


def cut(name, media, seq_in, seq_out, src_in=0, speed=1, **extra):
    base = {'id': name, 'rev': 0, 'media': media, 'scene': None, 'src_in_t': rational(src_in),
            'src_out_t': rational(src_in + (seq_out - seq_in) / FPS * speed), 'seq_in': seq_in,
            'seq_out': seq_out, 'speed': speed, 'origin': 'new', 'slot': None, 'layout': None,
            'motion': {'scale': 1, 'pos': [0.5, 0.5]}, 'opacity': 1, 'dissolve_in': 0, 'dissolve_out': 0}
    return {**base, **extra}


def document(w=1080, h=1920, **extra):
    base = {'schema': 'edit/3', 'sequence': {'w': w, 'h': h, 'fps': {'num': FPS, 'den': 1}, 'out_fps': {'num': FPS, 'den': 1}, 'length': 0},
            'markers': {'beat_grid': None, 'list': []}, 'cuts': [], 'slates': [], 'text_slots': {}, 'texts': {},
            'audio': {'tracks': {'a1': {'kind': 'music', 'level_db': 0}}, 'clips': [], 'mutes': [],
                      'target': {'lufs': -14, 'tp': -1}}, 'outputs': []}
    return {**base, **extra}


def cue(name, seq_in, seq_out, text, slot):
    return {'id': name, 'rev': 0, 'seq_in': seq_in, 'seq_out': seq_out, 'text': text, 'slot': slot}


def sound(name, media, seq_in, seq_out, atempo=1):
    return {'id': name, 'rev': 0, 'track': 'a1', 'media': media, 'seq_in': seq_in, 'seq_out': seq_out,
            'src_in_t': rational(0), 'level_db': None, 'fade_in': 0, 'fade_out': 0, 'atempo': atempo}


def media_info(path, kind):
    data = json.loads(subprocess.check_output(
        ['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(path)]))
    video = next((s for s in data['streams'] if s['codec_type'] == 'video'), {})
    duration = data['format'].get('duration')
    if kind == 'image':
        video = {}
    return {'name': path.name, 'kind': kind, 'probe': {
        'width': video.get('width'), 'height': video.get('height'), 'codec': video.get('codec_name'),
        'duration': float(duration) if duration else None,
        'has_audio': any(s['codec_type'] == 'audio' for s in data['streams'])}}


@pytest.fixture
def render(server, run_worker, tmp_path):
    def run(doc, sources, w=None, h=None, preset='review', ass=None, fonts=None, fps=None, max_bitrate_kbps=None):
        w, h = w or doc['sequence']['w'], h or doc['sequence']['h']
        key = 'render/project-1/main__v3.mp4'
        inputs = {f'src:{name}': server.add_blob(path.name, path) for name, (path, _) in sources.items()}
        media = {name: media_info(path, kind) for name, (path, kind) in sources.items()}
        if ass is None:
            ass = subprocess.check_output(['node', str(Path(__file__).with_name('generate-ass.mjs'))],
                                          input=json.dumps(doc, ensure_ascii=False).encode()).decode()
        fonts = fonts or {}
        inputs.update({f'font:{name}': server.add_blob(path.name, path) for name, path in fonts.items()})
        chosen = {key_: value for key_, value in (('fps', fps), ('max_bitrate_kbps', max_bitrate_kbps)) if value}
        server.job('render', inputs, {'output': {'name': 'main', 'lang': 'ko', 'w': w, 'h': h, 'preset': preset, **chosen},
                                      'version': 3, 'key': key, 'doc': doc, 'media': media, 'ass': ass,
                                      'fonts': [{'id': name, 'name': path.name} for name, path in fonts.items()]})
        run_worker()
        action, payload = server.wait(timeout=600)
        assert action == 'complete', payload
        output = tmp_path / 'output.mp4'
        output.write_bytes(server.blobs[payload['result']['key']])
        return payload['result'], output
    return run


@pytest.fixture
def counted(tmp_path):
    output = tmp_path / 'counted.mp4'
    cells = "if(lt(Y,27),if(mod(floor(N/pow(2,floor(X/24))),2),235,16),80)"
    ffmpeg('-f', 'lavfi', '-i', f'color=black:s=192x108:r={FPS}:d=10',
           '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=10',
           '-vf', f"geq=lum='{cells}':cb=128:cr=128,scale=1920:1080:flags=neighbor",
           '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', output)
    return output


def count_frames(path):
    return int(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-count_frames',
                                        '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', str(path)]))


def picture(path, index=0):
    data = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(path), '-vf', f'select=eq(n\\,{index})',
                                    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'])
    import io
    return np.asarray(Image.open(io.BytesIO(data)).convert('RGB')).astype(int)


def near(pixels, color, tolerance=70):
    return (np.abs(pixels - np.asarray(color)).max(axis=-1) < tolerance)


def numbers(path, width=1080, row=700):
    data = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(path), '-vf',
                                    f'format=gray,crop={width}:2:0:{row}', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
    cell = width / 8
    return [sum((data[pos + int(cell * bit + cell / 2)] > 128) << bit for bit in range(8))
            for pos in range(0, len(data), width * 2)]


def sound_of(path):
    return np.frombuffer(subprocess.check_output(
        ['ffmpeg', '-v', 'error', '-i', str(path), '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']), np.float32)


def loudness(path):
    log = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', str(path), '-vn', '-af',
                          'loudnorm=print_format=json', '-f', 'null', '-'], check=True, capture_output=True, text=True).stderr
    stats = json.loads(re.findall(r'\{[^{}]*\}', log)[-1])
    return float(stats['input_i']), float(stats['input_tp'])


def test_sequence_renders_frames_loudness_and_anchored_captions(render, counted):
    slot = {'font': 'Pretendard-Black', 'size': 80, 'color': '#FFFFFF', 'max_width': 1000}
    doc = document(
        cuts=[cut('a', 'src', 0, 150), cut('b', 'src', 150, 250, speed=2)],
        text_slots={'head': {**slot, 'pos': [540, 200], 'anchor': 'top', 'pill': {'bg': '#FF00FF', 'fg': '#FFFFFF'}},
                    'foot': {**slot, 'pos': [540, 1720], 'anchor': 'bottom', 'pill': {'bg': '#00FFFF', 'fg': '#000000'}}},
        texts={'ko': [cue('t1', 0, 250, '위에 붙는 자막 덩이', 'head'), cue('t2', 0, 250, '아래에 붙는\n두 줄 자막 덩이', 'foot')]})
    doc['audio']['clips'] = [sound('s', 'src', 0, 250)]
    result, output = render(doc, {'src': (counted, 'video')}, preset='final')
    assert count_frames(output) == result['frames'] == 250
    assert len(sound_of(output)) >= 10 * 48000
    lufs, peak = loudness(output)
    assert abs(lufs + 14) <= 0.5 and peak <= -1
    assert abs(result['lufs'] + 14) <= 0.5 and result['peak_dbtp'] <= -1
    frame = picture(output, 100)
    top = np.flatnonzero(near(frame, MAGENTA).any(axis=1))
    bottom = np.flatnonzero(near(frame, CYAN).any(axis=1))
    assert abs(top[0] - 200) <= 2
    assert abs(bottom[-1] + 1 - 1720) <= 2
    assert (result['w'], result['h'], result['fps_num'], result['fps_den']) == (1080, 1920, 25, 1)
    assert result['key'] == 'render/project-1/main__v3.mp4' and result['size'] == output.stat().st_size
    assert result['max_rss_mb'] > 0 and result['warnings'] == []


def test_double_speed_cut_shows_every_other_source_frame(render, counted):
    result, output = render(document(cuts=[cut('b', 'src', 0, 100, speed=2)]), {'src': (counted, 'video')})
    shown = numbers(output)
    assert len(shown) == result['frames'] == 100
    assert all(abs(number - 2 * k) <= 1 for k, number in enumerate(shown)), shown


def test_split_layout_places_cropped_and_flipped_panels(render, tmp_path):
    source = tmp_path / 'halves.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=960x1080:r=25:d=1', '-f', 'lavfi', '-i', 'color=blue:s=960x1080:r=25:d=1',
           '-filter_complex', 'hstack', '-pix_fmt', 'yuv420p', source)
    crop = {'cx': 0.5, 'cy': 0.5, 'h': 1.0}
    layout = {'preset': 'split2', 'bg': {'kind': 'black'}, 'panels': [
        {'rect': [80, 450, 920, 690], 'crop': crop},
        {'rect': [80, 1158, 920, 690], 'crop': crop, 'flip': True}]}
    _, output = render(document(cuts=[cut('a', 'src', 0, 10, layout=layout)]), {'src': (source, 'video')})
    frame = picture(output, 5)
    red, blue, black = (255, 0, 0), (0, 0, 255), (0, 0, 0)
    expected = {(83, 453): red, (996, 1137): blue, (90, 795): red, (990, 795): blue,
                (83, 1161): blue, (996, 1845): red, (77, 795): black, (1003, 795): black,
                (540, 447): black, (540, 1149): black, (540, 1851): black}
    for (x, y), color in expected.items():
        assert near(frame[y, x], color, 50), ((x, y), frame[y, x], color)


def test_upper_track_alpha_shows_lower_track(render, tmp_path):
    lower = tmp_path / 'lower.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'color=blue:s=640x360:r=25:d=1', '-pix_fmt', 'yuv420p', lower)
    half = Image.new('RGBA', (640, 360), (0, 0, 0, 0))
    half.paste((0, 255, 0, 255), (320, 0, 640, 360))
    half.save(tmp_path / 'half.png')
    upper = tmp_path / 'upper.mov'
    ffmpeg('-loop', '1', '-framerate', '25', '-t', '1', '-i', tmp_path / 'half.png', '-c:v', 'qtrle', '-pix_fmt', 'argb', upper)
    doc = document(640, 360, cuts=[cut('top', 'over', 0, 20, track=2), cut('low', 'base', 0, 20)])
    _, output = render(doc, {'base': (lower, 'video'), 'over': (upper, 'video')})
    frame = picture(output, 10)
    assert near(frame[180, 160], (0, 0, 255), 50), frame[180, 160]
    assert near(frame[180, 480], (0, 255, 0), 50), frame[180, 480]


def test_placed_prores_4444_overlay_shows_lower_track(render, tmp_path):
    lower = tmp_path / 'lower.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'color=blue:s=640x360:r=25:d=1', '-pix_fmt', 'yuv420p', lower)
    half = Image.new('RGBA', (640, 360), (0, 0, 0, 0))
    half.paste((0, 255, 0, 255), (320, 0, 640, 360))
    half.save(tmp_path / 'half.png')
    upper = tmp_path / 'upper.mov'
    ffmpeg('-loop', '1', '-framerate', '25', '-t', '1', '-i', tmp_path / 'half.png',
           '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p12le', upper)
    placed = {'scale': 0.5, 'pos': [0.75, 0.75]}
    doc = document(640, 360, cuts=[cut('top', 'over', 0, 20, track=2, motion=placed), cut('low', 'base', 0, 20)])
    _, output = render(doc, {'base': (lower, 'video'), 'over': (upper, 'video')})
    frame = picture(output, 10)
    for x, y in ((160, 90), (400, 270)):
        assert near(frame[y, x], (0, 0, 255), 50), ((x, y), frame[y, x])
    assert near(frame[270, 560], (0, 255, 0), 50), frame[270, 560]


def test_upper_layout_without_background_keeps_lower_track(render, tmp_path):
    for name, color in (('lower', 'blue'), ('upper', 'red')):
        ffmpeg('-f', 'lavfi', '-i', f'color={color}:s=640x360:r=25:d=1', '-pix_fmt', 'yuv420p', tmp_path / f'{name}.mp4')
    layout = {'preset': 'wide', 'bg': {'kind': 'none'},
              'panels': [{'rect': [220, 120, 200, 120], 'crop': {'cx': 0.5, 'cy': 0.5, 'h': 1.0}}]}
    doc = document(640, 360, cuts=[cut('low', 'base', 0, 20), cut('top', 'over', 0, 20, track=2, layout=layout)])
    _, output = render(doc, {'base': (tmp_path / 'lower.mp4', 'video'), 'over': (tmp_path / 'upper.mp4', 'video')})
    frame = picture(output, 10)
    for x, y in ((100, 60), (540, 300), (214, 180), (426, 180), (320, 114), (320, 246)):
        assert near(frame[y, x], (0, 0, 255), 50), ((x, y), frame[y, x])
    for x, y in ((320, 180), (226, 126), (413, 233)):
        assert near(frame[y, x], (255, 0, 0), 50), ((x, y), frame[y, x])


def test_blur_background_takes_brightness_and_saturation_from_the_document(render, tmp_path):
    bright = tmp_path / 'bright.mp4'
    ffmpeg('-f', 'lavfi', '-i', f'color=0xC86450:s=640x360:r={FPS}:d=1', '-pix_fmt', 'yuv420p', bright)
    panels = [{'rect': [0, 132, 216, 120], 'crop': {'cx': 0.5, 'cy': 0.5, 'h': 1.0}}]
    plain = {'preset': 'wide', 'bg': {'kind': 'blur'}, 'panels': panels}
    tuned = {'preset': 'wide', 'bg': {'kind': 'blur', 'brightness': 0, 'saturation': 1}, 'panels': panels}
    doc = document(216, 384, cuts=[cut('a', 'src', 0, 10, layout=plain), cut('b', 'src', 10, 20, layout=tuned)])
    _, output = render(doc, {'src': (bright, 'video')})
    default_band, tuned_band = (picture(output, index)[:100].mean() for index in (5, 15))
    assert tuned_band > default_band + 20, (default_band, tuned_band)


@pytest.mark.parametrize('extra, moving', [({'grain': 3}, True), ({}, False)])
def test_grain_changes_a_still_picture_every_frame(render, tmp_path, extra, moving):
    flat = tmp_path / 'flat.mp4'
    ffmpeg('-f', 'lavfi', '-i', f'color=gray:s=216x384:r={FPS}:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', flat)
    doc = document(w=216, h=384, cuts=[cut('a', 'flat', 0, 10)], **extra)
    _, output = render(doc, {'flat': (flat, 'video')}, preset='final')
    assert bool((picture(output, 4) != picture(output, 5)).any()) is moving


def planes(path, index, w, h, filters=''):
    raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(path), '-vf', f'{filters}select=eq(n\\,{index})',
                                   '-frames:v', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'])
    area = w * h
    y = np.frombuffer(raw[:area], np.uint8).reshape(h, w).astype(float)
    u = np.frombuffer(raw[area:area * 5 // 4], np.uint8).reshape(h // 2, w // 2).astype(float)
    v = np.frombuffer(raw[area * 5 // 4:], np.uint8).reshape(h // 2, w // 2).astype(float)
    return y, u, v


def eroded(mask, radius):
    inside = mask.copy()
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            inside &= np.roll(np.roll(mask, dy, 0), dx, 1)
    return inside


def mean_gaps(first, second, region):
    """Absolute difference of the Y, U and V means inside a full-size region mask."""
    chroma = region[::2, ::2]
    return [abs(a[mask].mean() - b[mask].mean()) for a, b, mask in zip(first, second, (region, chroma, chroma))]


YELLOW_ASS = '''[Script Info]
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Pretendard Black,300,&H004AE8FF,&H004AE8FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,물
'''


def test_rgb_matrix_draws_caption_colour_like_an_untagged_ffmpeg_ass_render(render, server, tmp_path):
    flat = tmp_path / 'flat.mp4'
    ffmpeg('-f', 'lavfi', '-i', f'color=gray:s=640x360:r={FPS}:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', flat)
    captions = tmp_path / 'yellow.ass'
    captions.write_text(YELLOW_ASS, encoding='utf-8')
    reference = planes(flat, 5, 640, 360, f"ass=filename={captions}:fontsdir={FONTS},")
    region = eroded(reference[0] > 180, 4)
    assert region.sum() > 2000
    tagged = planes(flat, 5, 640, 360, f"setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709,ass=filename={captions}:fontsdir={FONTS},")
    follows_tag = max(mean_gaps(tagged, reference, region)) >= 3
    gaps = {}
    for name, extra in (('matrix', {'rgb_matrix': 'bt601'}), ('plain', {})):
        doc = document(640, 360, cuts=[cut('low', 'base', 0, 20)], **extra)
        _, output = render(doc, {'base': (flat, 'video')}, ass=YELLOW_ASS)
        gaps[name] = mean_gaps(planes(output, 5, 640, 360), reference, region)
        server.calls.clear()
    assert max(gaps['matrix']) <= 1, gaps
    assert not follows_tag or max(gaps['plain']) >= 3, gaps


def test_rgb_matrix_converts_an_rgb_alpha_overlay_like_ffmpeg_overlay(render, server, tmp_path):
    lower = tmp_path / 'lower.mp4'
    ffmpeg('-f', 'lavfi', '-i', f'color=gray:s=640x360:r={FPS}:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', lower)
    half = Image.new('RGBA', (640, 360), (0, 0, 0, 0))
    half.paste((22, 163, 74, 255), (320, 0, 640, 360))
    half.save(tmp_path / 'green.png')
    upper = tmp_path / 'upper.mov'
    ffmpeg('-loop', '1', '-framerate', str(FPS), '-t', '1', '-i', tmp_path / 'green.png', '-c:v', 'qtrle', '-pix_fmt', 'argb', upper)
    reference_video = tmp_path / 'reference.mp4'
    ffmpeg('-i', lower, '-i', upper, '-filter_complex', '[0:v][1:v]overlay,format=yuv420p', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', reference_video)
    reference = planes(reference_video, 5, 640, 360)
    region = np.zeros((360, 640), bool)
    region[20:340, 340:620] = True
    gaps = {}
    for name, extra in (('matrix', {'rgb_matrix': 'bt601'}), ('plain', {})):
        doc = document(640, 360, cuts=[cut('top', 'over', 0, 20, track=2), cut('low', 'base', 0, 20)], **extra)
        _, output = render(doc, {'base': (lower, 'video'), 'over': (upper, 'video')})
        gaps[name] = mean_gaps(planes(output, 5, 640, 360), reference, region)
        server.calls.clear()
    assert max(gaps['matrix']) <= 1, gaps
    assert gaps['plain'][0] >= 5, gaps


def test_late_popping_caption_appears_at_its_cue(render):
    slot = {'font': 'Pretendard-Black', 'size': 60, 'color': '#FFFFFF', 'max_width': 600, 'pos': [320, 180],
            'anim_in': {'type': 'pop', 'dur': 0}, 'pill': {'bg': '#FF00FF', 'fg': '#FFFFFF'}}
    doc = document(640, 360, text_slots={'late': slot}, texts={'ko': [cue('t', 100, 250, '늦은 자막', 'late')]})
    doc['sequence']['length'] = 250
    result, output = render(doc, {})
    assert result['frames'] == 250
    assert not near(picture(output, 98), MAGENTA).any()
    assert near(picture(output, 105), MAGENTA).sum() > 500


def test_picture_cut_is_drawn_contained(render, tmp_path):
    source = tmp_path / 'card.png'
    Image.new('RGB', (400, 400), (255, 255, 0)).save(source)
    result, output = render(document(cuts=[cut('p', 'img', 0, 12)]), {'img': (source, 'image')})
    assert result['frames'] == 12
    frame = picture(output, 11)
    for x, y in ((540, 960), (4, 424), (1075, 1495)):
        assert near(frame[y, x], (255, 255, 0), 50), ((x, y), frame[y, x])
    for x, y in ((540, 415), (540, 1505)):
        assert near(frame[y, x], (0, 0, 0), 50), ((x, y), frame[y, x])


def test_tempo_changed_sound_fills_its_slot_and_fonts_are_found_by_name(render, tmp_path, monkeypatch):
    folder = tmp_path / 'fonts'
    folder.mkdir()
    shutil.copyfile(FONTS / 'Pretendard-SemiBold.ttf', folder / 'MyFont.ttf')
    monkeypatch.setenv('TEMPEST_FONT_DIR', f'{tmp_path / "none"}:{folder}')
    source = tmp_path / 'voice.wav'
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4.6',
           '-f', 'lavfi', '-i', 'sine=frequency=1500:sample_rate=48000:duration=2',
           '-filter_complex', '[0:a][1:a]concat=n=2:v=0:a=1', source)
    plain = {'size': 100, 'color': '#FF00FF', 'max_width': 1000, 'anchor': 'top', 'outline': None, 'shadow': False}
    slots = {name: {**plain, 'font': font, 'pos': [540, y]} for name, font, y in
             (('own', 'myfont', 200), ('lost', 'NoSuchFont', 600), ('black', 'pretendard-black', 1000))}
    doc = document(text_slots=slots, texts={'ko': [cue(name, 0, 175, '글꼴 견본 문장', name) for name in slots]})
    doc['sequence']['length'] = 175
    doc['audio']['clips'] = [sound('s', 'voice', 25, 125, atempo=1.15)]
    result, output = render(doc, {'voice': (source, 'audio')})
    samples = sound_of(output)
    assert len(samples) >= 7 * 48000
    active = np.flatnonzero(np.abs(samples) > 0.02)
    assert abs(active[0] / 48000 - 1.0) <= 1 / FPS
    assert abs(active[-1] / 48000 - 5.0) <= 1 / FPS
    for start in (2.0, 4.7):
        part = samples[int(start * 48000):int((start + 0.2) * 48000)]
        frequency = np.count_nonzero(np.diff(np.signbit(part))) / 2 / 0.2
        assert abs(frequency - 440) <= 10, (start, frequency)
    assert result['frames'] == 175
    frame = picture(output, 100)
    own, lost, black = (near(frame[y:y + 150], MAGENTA, 100).sum() for y in (200, 600, 1000))
    assert black > 0 and abs(lost - black) <= black * 0.02
    assert own < black * 0.85
    assert any('NoSuchFont' in warning for warning in result['warnings'])
    assert not any('myfont' in warning.lower() for warning in result['warnings'])


def test_muted_sound_clip_is_left_out(render, tmp_path):
    source = tmp_path / 'tone.wav'
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', source)
    doc = document(640, 360)
    doc['audio']['clips'] = [{**sound('silenced', 'tone', 0, 50), 'muted': True}, sound('heard', 'tone', 50, 100)]
    _, output = render(doc, {'tone': (source, 'audio')})
    samples = sound_of(output)
    silenced, heard = (np.abs(samples[int(start * 48000):int((start + 1.6) * 48000)]).max() for start in (0.2, 2.2))
    assert silenced < 0.02 < heard, (silenced, heard)


def test_shorts_caption_fonts_are_bundled(render):
    fonts = ('Mongdol-Black', 'Mongdol-ExtraBold', 'Gaegu-Bold')
    slots = {font: {'font': font, 'size': 40, 'color': '#FFFFFF', 'max_width': 600, 'pos': [320, 60 + 120 * index]}
             for index, font in enumerate(fonts)}
    doc = document(640, 360, text_slots=slots, texts={'ko': [cue(font, 0, 10, '글꼴 견본', font) for font in fonts]})
    doc['sequence']['length'] = 10
    result, _ = render(doc, {})
    assert not [warning for warning in result['warnings'] if 'font not found' in warning]


def test_ass_renders_missing_glyphs_with_bundled_fallback(render):
    ass = '''[Script Info]
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Gaegu,100,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:00.40,Default,,0,0,0,,※ →
'''
    doc = document(640, 360)
    doc['sequence']['length'] = 10
    result, output = render(doc, {}, ass=ass)
    frame = picture(output, 5)
    assert (frame[100:260, 200:320] > 80).any()
    assert (frame[100:260, 320:440] > 80).any()
    assert any('※' in warning or '→' in warning for warning in result['warnings'])


def test_slate_ass_renders_background_and_text(render):
    markers = {'beat_grid': {'bpm': 150, 'offset_frame': 0, 'bars': 4, 'source': None}, 'list': []}
    slate = {'id': 's', 'rev': 0, 'bg': '#223355', 'slot': {'from_marker': 0, 'to_marker': 1},
             'text': {'ko': '가짜'}, 'preset': 'slate'}
    doc = document(640, 360, markers=markers, slates=[slate])
    _, output = render(doc, {})
    frame = picture(output, 5)
    assert near(frame[20, 20], (51, 51, 51), 50)
    assert frame[120:240, 220:420].max() > 180


def test_existing_slot_effects_render(render):
    styles = {
        'fade_in': {'anim_in': {'type': 'fade', 'dur': 3}},
        'pop': {'anim_in': {'type': 'pop', 'dur': 3}},
        'slide': {'anim_in': {'type': 'slide', 'dur': 3}},
        'fade_out': {'anim_out': {'type': 'fade', 'dur': 3}},
        'glow': {'glow': '#00FF00'},
        'pill': {'pill': {'bg': '#0000FF', 'fg': '#FFFFFF'}},
        'outline': {'outline': {'color': '#FF0000', 'width': 4}},
        'shadow': {'shadow': True},
    }
    slots = {name: {'font': 'Pretendard-Black', 'size': 32, 'pos': [160 + (index % 2) * 320, 45 + (index // 2) * 90],
                    'color': '#FFFFFF', 'outline': None, 'shadow': False, **effect}
             for index, (name, effect) in enumerate(styles.items())}
    doc = document(640, 360, text_slots=slots, texts={'ko': [cue(name, 0, 20, '가짜', name) for name in styles]})
    doc['sequence']['length'] = 20
    _, output = render(doc, {})
    frame = picture(output, 10)
    for index in range(len(styles)):
        x, y = 160 + (index % 2) * 320, 45 + (index // 2) * 90
        assert frame[y - 40:y + 40, x - 100:x + 100].max() > 180
    glow = frame[185:265, 60:260]
    pill = frame[185:265, 380:580]
    outline = frame[275:355, 60:260]
    assert ((glow[:, :, 1] > 25) & (glow[:, :, 1] > glow[:, :, 0] + 15)).any()
    assert ((pill[:, :, 2] > 120) & (pill[:, :, 2] > pill[:, :, 0] + 50)).any()
    assert ((outline[:, :, 0] > 120) & (outline[:, :, 0] > outline[:, :, 1] + 50)).any()


def test_synthetic_ass_roundtrip_matches_every_frame(tmp_path):
    source = Path(__file__).resolve().parents[2] / 'packages' / 'edit-doc' / 'tests' / 'fixtures' / 'synthetic.ass'
    generated = tmp_path / 'result.ass'
    generated.write_bytes(subprocess.check_output(['node', str(Path(__file__).with_name('roundtrip-ass.mjs'))],
                                                  input=source.read_bytes()))
    stats = tmp_path / 'psnr.log'
    graph = (f'[0:v]split[a][b];[a]ass={source}:fontsdir={FONTS}[x];'
             f'[b]ass={generated}:fontsdir={FONTS}[y];[x][y]psnr=stats_file={stats}')
    subprocess.run(['ffmpeg', '-hide_banner', '-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=25:d=4',
                    '-filter_complex', graph, '-f', 'null', '-'], check=True, capture_output=True)
    frames = stats.read_text().splitlines()
    assert len(frames) == 100
    for frame in frames:
        value = re.search(r'psnr_avg:([\d.]+|inf)', frame)
        assert value and (value.group(1) == 'inf' or float(value.group(1)) >= 50), frame


def ink_box(pixels):
    rows, columns = np.nonzero(pixels > 128)
    assert rows.size, 'no text pixels'
    return np.array([columns.min(), rows.min(), columns.max(), rows.max()])


def test_imported_titles_sit_where_premiere_puts_them(render):
    from tempest_worker.fontinfo import read_font

    path = FONTS / 'Mongdol-Black.ttf'
    info = read_font(path)
    width, height, em, leading = 1280, 720, 96, -20
    layers = [{'text': text, 'font': info['postscript_name'], 'size': em, 'align': align, 'leading': leading, 'pos': pos}
              for text, align, pos in (('Left Title', 0, [0.05, 0.3]), ('Center Title', 2, [0.5, 0.5]),
                                       ('Right Title', 1, [0.95, 0.7]), ('Onward,\nEvery Door', 2, [0.5, 0.55]))]
    titles = [{'layer': layer, 'seq_in': 10 * index, 'seq_out': 10 * index + 10} for index, layer in enumerate(layers)]
    sequence = {'w': width, 'h': height, 'fps': {'num': FPS, 'den': 1}, 'out_fps': {'num': FPS, 'den': 1}, 'length': 40}
    ass = subprocess.check_output(['node', str(Path(__file__).with_name('generate-titles.mjs'))],
                                  input=json.dumps({'sequence': sequence, 'metrics': info, 'titles': titles}).encode()).decode()
    doc = document(width, height)
    doc['sequence']['length'] = 40
    result, output = render(doc, {}, ass=ass, fonts={'brand': path})
    assert not [warning for warning in result['warnings'] if 'font' in warning]
    face = ImageFont.truetype(str(path), em)
    for index, layer in enumerate(layers):
        expected = Image.new('L', (width, height), 0)
        draw = ImageDraw.Draw(expected)
        lines = layer['text'].split('\n')
        gap = 1.2 * em + leading
        for line, text in enumerate(lines):
            baseline = layer['pos'][1] * height + (line - (len(lines) - 1) / 2) * gap
            draw.text((layer['pos'][0] * width, baseline), text, font=face, fill=255,
                      anchor=('ls', 'rs', 'ms')[layer['align']])
        shown = picture(output, 10 * index + 5).mean(axis=2)
        difference = np.abs(ink_box(shown) - ink_box(np.asarray(expected)))
        assert difference.max() <= 3, (layer['text'], ink_box(shown), ink_box(np.asarray(expected)))


def renamed_font(path):
    data = (FONTS / 'Pretendard-Black.ttf').read_bytes()
    for encoding in ('utf-16-be', 'ascii'):
        data = data.replace('Pretendard'.encode(encoding), 'Faketitles'.encode(encoding))
    path.write_bytes(data)
    return path


def test_font_probe_reads_names_and_metrics(server, run_worker, tmp_path):
    server.job('font_probe', {'source': server.add_blob('upload.ttf', renamed_font(tmp_path / 'upload.ttf'))})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    result = payload['result']
    assert result['postscript_name'] == 'Faketitles-Black' and result['full_name'] == 'Faketitles Black'
    assert 'Faketitles Black' in result['families'] and 'Faketitles' in result['families']
    assert (result['units_per_em'], result['win_ascent'], result['win_descent']) == (2048, 1950, 494)


def test_project_font_is_found_by_its_postscript_name(render, tmp_path):
    slot = {'font': 'Faketitles-Black', 'size': 60, 'color': '#FFFFFF', 'pos': [320, 180], 'bold': 0}
    doc = document(640, 360, text_slots={'brand': slot}, texts={'ko': [cue('t', 0, 10, 'Brand', 'brand')]})
    doc['sequence']['length'] = 10
    result, _ = render(doc, {}, fonts={'brand': renamed_font(tmp_path / 'upload.ttf')})
    assert not [warning for warning in result['warnings'] if 'font not found' in warning]
