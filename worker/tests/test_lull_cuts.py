import pytest

from conftest import ffmpeg
from tempest_worker.lull_cuts import detect_lull_cuts

FPS = 30
RATE = 22050


def busy_picture(seconds):
    return f'testsrc2=s=160x90:r={FPS}:d={seconds}'


def busy_sound(seconds):
    return f"aevalsrc='sin(2*PI*880*t)*lt(mod(t,0.2),0.05)':s={RATE}:d={seconds}"


def quiet_picture(seconds):
    return f'color=gray:s=160x90:r={FPS}:d={seconds}'


def quiet_sound(seconds):
    return f'anullsrc=r={RATE}:cl=mono,atrim=duration={seconds}'


def make_video(path, parts):
    """parts: (busy, seconds) pairs joined into one clip with motion and beeps, or a still gray screen and silence."""
    inputs, labels = [], []
    for index, (busy, seconds) in enumerate(parts):
        picture = busy_picture(seconds) if busy else quiet_picture(seconds)
        sound = busy_sound(seconds) if busy else quiet_sound(seconds)
        inputs += [f'{picture},format=yuv420p[v{index}]', f'{sound},aformat=sample_rates={RATE}:channel_layouts=mono[a{index}]']
        labels.append(f'[v{index}][a{index}]')
    graph = ';'.join(inputs) + ';' + ''.join(labels) + f'concat=n={len(parts)}:v=1:a=1[v][a]'
    ffmpeg('-filter_complex', graph, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast',
           '-c:a', 'aac', path)


def test_cuts_land_inside_the_two_quiet_gaps(tmp_path):
    video = tmp_path / 'gaps.mp4'
    make_video(video, [(True, 6), (False, 2), (True, 6), (False, 2), (True, 6)])

    cuts = detect_lull_cuts(video, min_scene=3, max_scene=30)

    assert len(cuts) == 2, cuts
    first, second = (cut / FPS for cut in cuts)
    assert 6 <= first <= 8 and 14 <= second <= 16, (first, second)


def test_long_scenes_are_split_only_when_over_max_scene(tmp_path):
    video = tmp_path / 'busy.mp4'
    make_video(video, [(True, 30)])

    cuts = detect_lull_cuts(video, min_scene=3, max_scene=10)
    edges = [0, *cuts, 30 * FPS]
    assert all((end - start) / FPS <= 10 for start, end in zip(edges, edges[1:])), cuts
    assert detect_lull_cuts(video, min_scene=3, max_scene=60) == []
