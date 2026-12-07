import json
import subprocess
from pathlib import Path

import numpy as np
import pytest

from conftest import ffmpeg
from test_render import FPS, document, rational, render, sound_of

pytestmark = pytest.mark.timeout(660)


def scene_cuts(doc, ops, scenes):
    return json.loads(subprocess.check_output(
        ['node', str(Path(__file__).with_name('apply-ops.mjs'))],
        input=json.dumps({'doc': doc, 'ops': ops, 'scenes': scenes}).encode()))


def from_scene(name, scene, seq_in, audio):
    return {'op': 'cut.add_from_scene', 'args': {'id': name, 'scene_id': scene, 'seq_in': seq_in, 'audio': audio}}


def test_cut_sound_follows_the_cut_switch_and_skips_silent_sources(render, tmp_path):
    picture = ['-f', 'lavfi', '-i', f'testsrc2=s=320x180:r={FPS}:d=4']
    tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4']
    codec = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']
    spoken, quiet, still = tmp_path / 'spoken.mp4', tmp_path / 'quiet.mp4', tmp_path / 'still.png'
    ffmpeg(*picture, *tone, *codec, '-c:a', 'aac', '-shortest', spoken)
    ffmpeg(*picture, *codec, quiet)
    ffmpeg('-f', 'lavfi', '-i', 'color=gray:s=320x180', '-frames:v', '1', still)
    on = {'level_db': 0}
    doc = scene_cuts(document(w=320, h=180), [
        from_scene('on', 'spoken', 0, on),
        from_scene('off', 'spoken', FPS, None),
        from_scene('quiet', 'quiet', FPS * 2, on),
        {'op': 'cut.add', 'args': {'id': 'still', 'media': 'still', 'src_in_t': rational(0), 'src_out_t': rational(1), 'seq_in': FPS * 3, 'audio': on}},
    ], {name: {'media': name, 'in_t': rational(1), 'out_t': rational(2)} for name in ('spoken', 'quiet')})

    result, output = render(doc, {'spoken': (spoken, 'video'), 'quiet': (quiet, 'video'), 'still': (still, 'image')})

    sound = sound_of(output)
    levels = [float(np.sqrt(np.mean(sound[48000 * i + 12000:48000 * i + 36000] ** 2))) for i in range(4)]
    assert levels[0] > 0.01, f'cut with sound is silent: {levels}'
    assert max(levels[1:]) < 0.001, f'switched off, silent source or still image is audible: {levels}'
    assert result['warnings'] == []
