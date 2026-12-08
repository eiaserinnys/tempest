import pytest

from conftest import ffmpeg
from test_render import FPS, document, loudness, render, sound

pytestmark = pytest.mark.timeout(660)

SECONDS = 4
LEVELS = (-30, -10)


def tones(tmp_path):
    sources = {}
    for index, level in enumerate(LEVELS):
        path = tmp_path / f'tone{index}.wav'
        wave = f'{10 ** (level / 20):.9f}*sin(2*PI*997*t)'
        ffmpeg('-f', 'lavfi', '-i', f'aevalsrc={wave}|{wave}:s=48000:d={SECONDS}', '-c:a', 'pcm_f32le', path)
        sources[f'tone{index}'] = (path, 'audio')
    return sources


def joined(**extra):
    doc = document(w=160, h=284)
    doc['audio']['clips'] = [{**sound(f's{i}', f'tone{i}', i * SECONDS * FPS, (i + 1) * SECONDS * FPS), **extra}
                             for i in range(len(LEVELS))]
    doc['audio']['target'] = {'lufs': -19, 'tp': -1}
    return doc


def spans(output, tmp_path):
    values = []
    for index in range(len(LEVELS)):
        part = tmp_path / f'span{index}.wav'
        ffmpeg('-ss', index * SECONDS + 0.25, '-t', SECONDS - 0.5, '-i', output, '-vn', part)
        values.append(loudness(part)[0])
    return values


def test_each_clip_with_a_target_reaches_it(render, tmp_path):
    doc = joined(target_lufs=-16)
    doc['audio']['target'] = {'lufs': -16, 'tp': -1}
    result, output = render(doc, tones(tmp_path))
    values = spans(output, tmp_path)
    assert all(abs(value + 16) <= 0.5 for value in values), values
    assert result['warnings'] == []


def test_clips_without_a_target_keep_their_source_difference(render, tmp_path):
    result, output = render(joined(), tones(tmp_path))
    quiet, loud = spans(output, tmp_path)
    assert abs((loud - quiet) - (LEVELS[1] - LEVELS[0])) <= 0.5, (quiet, loud)
