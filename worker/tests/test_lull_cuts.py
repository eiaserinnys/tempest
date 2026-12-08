import pytest

from conftest import ffmpeg
from tempest_worker.lull_cuts import detect_lull_cuts

FPS = 30
RATE = 22050


def busy_picture(seconds):
    return f"nullsrc=s=160x90:r={FPS}:d={seconds},geq=lum='255*random(1)':cb=128:cr=128"


def busy_sound(seconds):
    return f"aevalsrc='sin(2*PI*880*t)*lt(mod(t,0.2),0.05)':s={RATE}:d={seconds}"


def picture(kind, seconds):
    size = '160x90'
    if kind == 'busy':
        return busy_picture(seconds)
    if kind == 'quiet':
        return f'color=gray:s={size}:r={FPS}:d={seconds}'
    if kind == 'dark':
        return f'color=black:s={size}:r={FPS}:d={seconds}'
    if kind == 'flash':
        return f'color=white:s={size}:r={FPS}:d={seconds}'
    if kind == 'moving':
        return f"nullsrc=s=160x90:r={FPS}:d={seconds},geq=lum='20+150*random(1)':cb=128:cr=128"
    texture = "128+60*sin(X*0.3+Y*0.1)+60*sin(X*0.11-Y*0.37)"
    return f"nullsrc=s=640x90:r={FPS}:d={seconds},geq=lum='{texture}':cb=128:cr=128,crop=160:90:x='2*n':y=0"


def sound(kind, seconds):
    if kind in ('quiet', 'flash'):
        return f'anullsrc=r={RATE}:cl=mono,atrim=duration={seconds}'
    return busy_sound(seconds)


def make_video(path, parts):
    """parts: (kind, seconds) pairs joined into one clip.

    busy: random noise picture with beeps. quiet: still gray screen and silence. dark: black screen with beeps.
    flash: still white screen and silence. moving: dim noise picture (no bright pixels) with beeps. pan: still texture scrolled two pixels per frame with beeps.
    """
    inputs, labels = [], []
    for index, (kind, seconds) in enumerate(parts):
        inputs += [f'{picture(kind, seconds)},format=yuv420p[v{index}]',
                   f'{sound(kind, seconds)},aformat=sample_rates={RATE}:channel_layouts=mono[a{index}]']
        labels.append(f'[v{index}][a{index}]')
    graph = ';'.join(inputs) + ';' + ''.join(labels) + f'concat=n={len(parts)}:v=1:a=1[v][a]'
    ffmpeg('-filter_complex_threads', '1', '-filter_complex', graph, '-map', '[v]', '-map', '[a]',
           '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path)


def test_cuts_land_inside_the_two_quiet_gaps(tmp_path):
    video = tmp_path / 'gaps.mp4'
    make_video(video, [('busy', 6), ('quiet', 2), ('busy', 6), ('quiet', 2), ('busy', 6)])

    cuts = detect_lull_cuts(video, min_scene=3, max_scene=30)

    assert len(cuts) == 2, cuts
    first, second = (cut / FPS for cut in cuts)
    assert 6 <= first <= 8 and 14 <= second <= 16, (first, second)


def test_long_scenes_are_split_only_when_over_max_scene(tmp_path):
    video = tmp_path / 'busy.mp4'
    make_video(video, [('busy', 30)])

    cuts = detect_lull_cuts(video, min_scene=3, max_scene=10)
    edges = [0, *cuts, 30 * FPS]
    assert all((end - start) / FPS <= 10 for start, end in zip(edges, edges[1:])), cuts
    assert detect_lull_cuts(video, min_scene=3, max_scene=60) == []


def test_black_screen_with_sound_gets_one_cut_at_its_start(tmp_path):
    video = tmp_path / 'dark.mp4'
    make_video(video, [('busy', 6), ('dark', 2), ('busy', 6)])

    cuts = detect_lull_cuts(video, min_scene=3, max_scene=30)

    assert len(cuts) == 1 and abs(cuts[0] / FPS - 6.0) <= 0.3, cuts


def test_steady_camera_pan_is_a_lull_even_with_sound(tmp_path):
    video = tmp_path / 'pan.mp4'
    make_video(video, [('busy', 6), ('pan', 3), ('busy', 6)])

    cuts = detect_lull_cuts(video, min_scene=3, max_scene=30)

    assert len(cuts) == 1 and 6 <= cuts[0] / FPS <= 9, cuts


def test_no_cut_lands_inside_a_full_screen_flash_and_the_cut_comes_before_it(tmp_path):
    video = tmp_path / 'flash.mp4'
    make_video(video, [('moving', 6), ('quiet', 0.5), ('flash', 1.0), ('quiet', 0.5), ('moving', 6)])

    cuts = detect_lull_cuts(video, min_scene=3, max_scene=30)

    assert len(cuts) == 1, cuts
    assert cuts[0] / FPS < 6.5, cuts


def test_cut_comes_at_least_0_4_seconds_before_motion_that_starts_right_after_the_valley(tmp_path):
    video = tmp_path / 'onset.mp4'
    make_video(video, [('moving', 6), ('quiet', 0.7), ('moving', 6), ('quiet', 2), ('moving', 6)])

    cuts = detect_lull_cuts(video, min_scene=3, max_scene=30)

    assert cuts and cuts[0] <= round((6.7 - 0.4) * FPS), cuts
