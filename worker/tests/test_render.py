import json
import re
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from conftest import ffmpeg

pytestmark = pytest.mark.timeout(240)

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
    base = {'schema': 'edit/3', 'sequence': {'w': w, 'h': h, 'fps': {'num': FPS, 'den': 1}, 'length': 0},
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
        'width': video.get('width'), 'height': video.get('height'),
        'duration': float(duration) if duration else None,
        'has_audio': any(s['codec_type'] == 'audio' for s in data['streams'])}}


@pytest.fixture
def render(server, run_worker, tmp_path):
    def run(doc, sources, w=None, h=None, preset='review'):
        w, h = w or doc['sequence']['w'], h or doc['sequence']['h']
        key = 'render/project-1/main__v3.mp4'
        inputs = {f'src:{name}': server.add_blob(path.name, path) for name, (path, _) in sources.items()}
        media = {name: media_info(path, kind) for name, (path, kind) in sources.items()}
        server.job('render', inputs, {'output': {'name': 'main', 'lang': 'ko', 'w': w, 'h': h, 'preset': preset},
                                      'version': 3, 'key': key, 'doc': doc, 'media': media})
        run_worker()
        action, payload = server.wait(timeout=220)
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


def test_shorts_caption_fonts_are_bundled(render):
    fonts = ('Mongdol-Black', 'Mongdol-ExtraBold', 'Gaegu-Bold')
    slots = {font: {'font': font, 'size': 40, 'color': '#FFFFFF', 'max_width': 600, 'pos': [320, 60 + 120 * index]}
             for index, font in enumerate(fonts)}
    doc = document(640, 360, text_slots=slots, texts={'ko': [cue(font, 0, 10, '글꼴 견본', font) for font in fonts]})
    doc['sequence']['length'] = 10
    result, _ = render(doc, {})
    assert not [warning for warning in result['warnings'] if 'font not found' in warning]
