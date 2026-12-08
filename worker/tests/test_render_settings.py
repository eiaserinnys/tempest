import json
import subprocess

import pytest

from conftest import ffmpeg
from test_render import render, rational  # noqa: F401
from test_render_rate import NTSC30, NTSC60, counted_at, cut_at, doc_rate

pytestmark = pytest.mark.timeout(660)


def video_stream(path):
    data = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                               'stream=width,height,r_frame_rate,bit_rate', '-of', 'json', str(path)]))
    return data['streams'][0]


def test_chosen_size_and_rate_reach_the_encoded_file(render, tmp_path):
    doc = doc_rate(NTSC60, NTSC60, [cut_at('a', 0, 60, 0, NTSC60)])
    result, output = render(doc, {'src': (counted_at(tmp_path, '60000/1001'), 'video')}, w=540, h=960, preset='final', fps=NTSC30)
    stream = video_stream(output)
    assert (stream['width'], stream['height'], stream['r_frame_rate']) == (540, 960, '30000/1001')
    assert (result['w'], result['h'], result['fps_num'], result['fps_den']) == (540, 960, 30000, 1001)


def test_max_bitrate_caps_a_noisy_picture(render, server, tmp_path):
    noise = tmp_path / 'noise.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'nullsrc=s=640x360:r=25:d=4', '-vf', 'geq=random(1)*255:128:128',
           '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', noise)
    edit = {'num': 25, 'den': 1}
    doc = doc_rate(edit, edit, [cut_at('a', 0, 100, 0, edit)])
    rates = []
    for cap in (500, 4000):
        server.calls.clear()
        _, output = render(doc, {'src': (noise, 'video')}, w=640, h=360, preset='final', max_bitrate_kbps=cap)
        rates.append(int(video_stream(output)['bit_rate']))
    assert rates[0] <= 500 * 1000 * 1.25, rates
    assert rates[0] < rates[1], rates
