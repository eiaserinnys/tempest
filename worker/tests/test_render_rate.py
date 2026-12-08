import math
import subprocess

import numpy as np
import pytest
from PIL import Image

from conftest import ffmpeg, tagged_bt709
from test_render import count_frames, counted, document, near, numbers, render, sound, sound_of  # noqa: F401

pytestmark = pytest.mark.timeout(660)

NTSC60 = {'num': 60000, 'den': 1001}
NTSC30 = {'num': 30000, 'den': 1001}


def counted_at(tmp_path, rate, seconds=6):
    output = tmp_path / f"counted_{rate.replace('/', '_')}.mp4"
    cells = "if(lt(Y,27),if(mod(floor(N/pow(2,floor(X/24))),2),235,16),80)"
    ffmpeg('-f', 'lavfi', '-i', f'color=black:s=192x108:r={rate}:d={seconds}',
           '-f', 'lavfi', '-i', f'sine=frequency=440:sample_rate=48000:duration={seconds}',
           '-vf', f"geq=lum='{cells}':cb=128:cr=128,scale=1920:1080:flags=neighbor",
           '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', output)
    return output


def cut_at(name, seq_in, seq_out, src_frame, edit):
    step = edit['den'] / edit['num']
    return {'id': name, 'rev': 0, 'media': 'src', 'scene': None,
            'src_in_t': {'num': round(src_frame * step * 1000000), 'den': 1000000},
            'src_out_t': {'num': round((src_frame + seq_out - seq_in) * step * 1000000), 'den': 1000000},
            'seq_in': seq_in, 'seq_out': seq_out, 'speed': 1, 'origin': 'new', 'slot': None, 'layout': None,
            'motion': {'scale': 1, 'pos': [0.5, 0.5]}, 'opacity': 1, 'dissolve_in': 0, 'dissolve_out': 0}


def doc_rate(edit, out, cuts, length=0):
    doc = document(cuts=cuts)
    doc['sequence'].update({'fps': edit, 'out_fps': out, 'length': length})
    return doc


def expected_edit_frame(n, edit, out):
    return math.floor(n * (edit['num'] / edit['den']) / (out['num'] / out['den']) + 1e-9)


def out_frames(total, edit, out):
    return math.ceil(total * (out['num'] / out['den']) / (edit['num'] / edit['den']) - 1e-9)


def test_render_out_fps_picks_the_picture_shown_at_each_output_time(render, tmp_path):
    cuts = [cut_at('a', 0, 51, 0, NTSC60), cut_at('b', 51, 120, 120, NTSC60)]
    result, output = render(doc_rate(NTSC60, NTSC30, cuts), {'src': (counted_at(tmp_path, '60000/1001'), 'video')})
    shown = numbers(output)
    assert (result['fps_num'], result['fps_den']) == (30000, 1001)
    assert len(shown) == count_frames(output) == result['frames'] == out_frames(120, NTSC60, NTSC30) == 60
    want = [(e if e < 51 else 120 + e - 51) for e in (expected_edit_frame(n, NTSC60, NTSC30) for n in range(60))]
    assert shown == want, (shown, want)


@pytest.mark.parametrize('rate', [25, 24])
def test_sixty_to_integer_output_rates_follow_the_same_rule(render, tmp_path, rate):
    edit, out = {'num': 60, 'den': 1}, {'num': rate, 'den': 1}
    result, output = render(doc_rate(edit, out, [cut_at('a', 0, 100, 0, edit)]), {'src': (counted_at(tmp_path, '60'), 'video')})
    shown = numbers(output)
    assert (result['fps_num'], result['fps_den']) == (rate, 1)
    assert len(shown) == count_frames(output) == result['frames'] == out_frames(100, edit, out)
    assert shown == [expected_edit_frame(n, edit, out) for n in range(len(shown))], shown


def test_sixty_to_twenty_five_keeps_the_sound_length(render, tmp_path):
    edit, out = {'num': 60, 'den': 1}, {'num': 25, 'den': 1}
    doc = doc_rate(edit, out, [cut_at('a', 0, 120, 0, edit)])
    doc['audio']['clips'] = [sound('s', 'src', 0, 120)]
    result, output = render(doc, {'src': (counted_at(tmp_path, '60'), 'video')})
    assert abs(len(sound_of(output)) / 48000 - 120 / 60) < 0.08


def test_fifty_over_twenty_five_renders_like_plain_twenty_five(render, counted, tmp_path):
    plain = doc_rate({'num': 25, 'den': 1}, {'num': 25, 'den': 1}, [cut_at('a', 0, 60, 0, {'num': 25, 'den': 1}), cut_at('b', 60, 100, 75, {'num': 25, 'den': 1})])
    double = doc_rate({'num': 50, 'den': 1}, {'num': 25, 'den': 1}, [cut_at('a', 0, 120, 0, {'num': 25, 'den': 1}), cut_at('b', 120, 200, 75, {'num': 25, 'den': 1})])
    for cut in double['cuts']:
        cut['src_out_t'] = {'num': cut['src_in_t']['num'] + round((cut['seq_out'] - cut['seq_in']) / 50 * 1000000), 'den': 1000000}
    first, plain_output = render(plain, {'src': (counted, 'video')})
    second, double_output = render(double, {'src': (counted, 'video')})
    assert first['frames'] == second['frames'] == 100
    assert (second['fps_num'], second['fps_den']) == (25, 1)
    assert numbers(double_output) == numbers(plain_output)


def test_mixed_colour_tags_keep_every_output_frame_on_the_timeline(render, tmp_path):
    plain = counted_at(tmp_path, '60000/1001')
    card = tmp_path / 'card.jpg'
    Image.new('RGB', (320, 180), (200, 60, 40)).save(card, quality=95)
    cuts = [cut_at('a', 20, 100, 20, NTSC60),
            {**cut_at('b', 130, 230, 130, NTSC60), 'media': 'tagged'},
            {**cut_at('c', 180, 280, 20, NTSC60), 'track': 2},
            {**cut_at('d', 290, 360, 0, NTSC60), 'media': 'card'}]
    doc = doc_rate(NTSC60, NTSC30, cuts, length=360)
    doc['sequence'].update({'w': 320, 'h': 180})
    doc['audio']['clips'] = [sound('s', 'src', 0, 360)]
    result, output = render(doc, {'src': (plain, 'video'), 'tagged': (tagged_bt709(plain), 'video'), 'card': (card, 'image')})

    assert count_frames(output) == result['frames'] == 180
    video_seconds = float(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                                   '-show_entries', 'stream=duration', '-of', 'csv=p=0', str(output)]))
    assert abs(video_seconds - 180 * 1001 / 30000) < 0.001
    assert abs(len(sound_of(output)) / 48000 - 360 * 1001 / 60000) < 0.08

    shown = numbers(output, width=320, row=20)
    rgb = np.frombuffer(subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(output), '-f', 'rawvideo',
                                                 '-pix_fmt', 'rgb24', '-']), np.uint8).reshape(-1, 180, 320, 3)
    card_colour = np.asarray(Image.open(card).convert('RGB')).mean(axis=(0, 1))
    for k in range(180):
        edit = 2 * k
        if edit < 20 or 100 <= edit < 130 or 280 <= edit < 290:
            assert rgb[k].max() < 12, (k, rgb[k].mean(axis=(0, 1)))
        elif edit >= 290:
            assert np.abs(rgb[k].mean(axis=(0, 1)) - card_colour).max() <= 6, (k, rgb[k].mean(axis=(0, 1)))
        else:
            source = edit - 160 if 180 <= edit < 280 else edit
            assert shown[k] == source % 256, (k, shown[k], source)
