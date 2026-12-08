import json
from pathlib import Path
import subprocess
import threading

import numpy as np
from PIL import Image
import pytest

from conftest import ffmpeg, frame_numbers
from test_lull_cuts import make_video
from tempest_worker.media import scene_detect
from tempest_worker.runner import Config, JobContext


def finish(server, run_worker):
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    return payload['result']


@pytest.mark.parametrize('vfr', [False, True])
def test_proxy_preserves_each_numbered_frame(server, run_worker, numbered, tmp_path, vfr):
    source = numbered(vfr)
    source_url = server.add_blob('source.mp4', source)
    pts_url = server.add_blob('pts.json', b'{"time_base_num":1,"time_base_den":60000,"pts":[]}')
    server.job('proxy', {'source': source_url, 'pts': pts_url}, {'height': 72, 'bitrate': '3M', 'gop': 15})
    result = finish(server, run_worker)
    proxy = tmp_path / 'proxy.mp4'
    proxy.write_bytes(server.blobs[result['key']])
    originals = frame_numbers(source)
    assert originals == list(range(90))
    assert frame_numbers(proxy) == originals
    assert result['frames'] == len(originals)


def test_proxy_converts_444_source_for_browser_playback(server, run_worker, tmp_path):
    source = tmp_path / 'source-444.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=128x72:r=30:d=1',
           '-c:v', 'libx264', '-pix_fmt', 'yuv444p', source)
    server.job('proxy', {'source': server.add_blob('source-444.mp4', source)}, {'height': 72})
    result = finish(server, run_worker)
    output = tmp_path / 'result.mp4'
    output.write_bytes(server.blobs[result['key']])
    stream = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=pix_fmt,profile', '-of', 'json', str(output)]))['streams'][0]
    assert stream == {'profile': 'High', 'pix_fmt': 'yuv420p'}


@pytest.mark.parametrize('alpha', [True, False])
def test_proxy_keeps_alpha_only_for_sources_that_have_it(server, run_worker, tmp_path, alpha):
    picture = Image.new('RGBA', (128, 72), (0, 0, 0, 0))
    picture.paste((0, 255, 0, 255), (64, 0, 128, 72))
    picture.save(tmp_path / 'half.png')
    source = tmp_path / 'source.mov'
    codec = ['prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p12le'] if alpha else ['libx264', '-pix_fmt', 'yuv420p']
    ffmpeg('-loop', '1', '-framerate', '25', '-t', '1', '-i', tmp_path / 'half.png', '-c:v', *codec, source)
    url = server.add_blob('source.mov', source)
    server.job('probe', {'source': url})
    assert finish(server, run_worker)['has_alpha'] is alpha
    server.calls.clear()
    server.job('proxy', {'source': url}, {'height': 72})
    action, payload = server.wait()
    assert action == 'complete', payload
    key = payload['result']['key']
    assert key.endswith('.webm' if alpha else '.mp4'), key
    assert payload['result']['frames'] == 25
    if alpha:
        proxy = tmp_path / 'proxy.webm'
        proxy.write_bytes(server.blobs[key])
        pixels = subprocess.check_output(['ffmpeg', '-v', 'error', '-c:v', 'libvpx-vp9', '-i', str(proxy),
                                          '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])
        opacity = np.frombuffer(pixels, np.uint8).reshape(72, 128, 4)[..., 3]
        assert opacity[36, 16] == 0
        assert opacity[36, 112] == 255


@pytest.mark.parametrize('fail_open', [False, True])
def test_scene_detect_downloads_http_input_and_cleans_up(server, tmp_path, monkeypatch, fail_open):
    import scenedetect

    source = tmp_path / 'source.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=128x72:r=30:d=1', '-c:v', 'libx264', source)
    url = server.add_blob('scene-input.mp4', source)
    work = tmp_path / 'work'
    work.mkdir()
    ctx = JobContext(Config(), {'inputs': {'proxy': url}, 'args': {}}, work, threading.Event())
    original = scenedetect.open_video
    opened = []

    def check_path(path, **kwargs):
        path = Path(path)
        opened.append(path)
        assert path.is_file() and path.parent == work
        if fail_open:
            raise RuntimeError('cannot open video')
        return original(str(path), **kwargs)

    monkeypatch.setattr(scenedetect, 'open_video', check_path)
    if fail_open:
        with pytest.raises(RuntimeError, match='cannot open video'):
            scene_detect(ctx)
    else:
        assert scene_detect(ctx)['scenes'] == [{'in_frame': 0, 'out_frame': 30}]
    assert len(opened) == 1
    assert not opened[0].exists()


def test_vfr_pts_table_matches_ffprobe_frame_count(server, run_worker, numbered):
    source = numbered(True)
    source_url = server.add_blob('source.mp4', source)
    server.job('probe', {'source': source_url})
    result = finish(server, run_worker)
    table = json.loads(server.blobs[result['pts_key']])
    count = int(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
        '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', str(source)]))
    assert result['vfr'] is True
    assert len(table['pts']) == result['frames'] == count == 90
    assert table['pts'] == sorted(table['pts'])


def patterned(path, parts):
    inputs, labels = [], ''
    for index, (source, frames) in enumerate(parts):
        inputs += ['-f', 'lavfi', '-i', f'{source}s=320x180:r=30:d={frames / 30}']
        labels += f'[{index}:v]'
    ffmpeg(*inputs, '-filter_complex', f'{labels}concat=n={len(parts)}:v=1:a=0,format=yuv420p[v]',
           '-map', '[v]', '-c:v', 'libx264', path)
    return path


PICTURE_A, PICTURE_B = 'testsrc=', 'smptebars='


@pytest.mark.parametrize('flash', ['white', 'red'])
def test_flash_not_cut(server, run_worker, tmp_path, flash):
    source = patterned(tmp_path / 'flash.mp4', [(PICTURE_A, 45), (f'color=c={flash}:', 3),
                                                (PICTURE_A, 45), (PICTURE_B, 45)])
    server.job('scene_detect', {'proxy': server.add_blob('flash.mp4', source)})
    scenes = finish(server, run_worker)['scenes']
    assert len(scenes) == 2, scenes
    assert abs(scenes[1]['in_frame'] - 93) <= 1
    assert scenes[0]['in_frame'] == 0 and scenes[1]['out_frame'] == 138


def test_near_real_cut_kept(server, run_worker, tmp_path):
    source = patterned(tmp_path / 'near.mp4', [(PICTURE_A, 45), ('color=c=white:', 3),
                                               (PICTURE_A, 9), (PICTURE_B, 45)])
    server.job('scene_detect', {'proxy': server.add_blob('near.mp4', source)})
    scenes = finish(server, run_worker)['scenes']
    assert len(scenes) == 2, scenes
    assert abs(scenes[1]['in_frame'] - 57) <= 1


def test_four_hard_cuts(server, run_worker, tmp_path):
    source = tmp_path / 'scenes.mp4'
    # Five distinct solid colours, each exactly 30 frames at 30 fps.
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=128x72:r=30:d=1',
           '-f', 'lavfi', '-i', 'color=green:s=128x72:r=30:d=1',
           '-f', 'lavfi', '-i', 'color=blue:s=128x72:r=30:d=1',
           '-f', 'lavfi', '-i', 'color=white:s=128x72:r=30:d=1',
           '-f', 'lavfi', '-i', 'color=black:s=128x72:r=30:d=1',
           '-filter_complex', '[0:v][1:v][2:v][3:v][4:v]concat=n=5:v=1:a=0[v]',
           '-map', '[v]', '-c:v', 'libx264', source)
    server.job('scene_detect', {'proxy': server.add_blob('scenes.mp4', source)},
               {'detector': 'adaptive', 'adaptive_threshold': 2.5, 'min_scene_len': 15, 'same_picture': 0.65})
    scenes = finish(server, run_worker)['scenes']
    assert len(scenes) == 5
    assert scenes[0]['in_frame'] == 0 and scenes[-1]['out_frame'] == 150
    assert all(abs(scene['in_frame'] - expected) <= 1 for scene, expected in zip(scenes[1:], [30, 60, 90, 120]))
    assert all(a['out_frame'] == b['in_frame'] for a, b in zip(scenes, scenes[1:]))


@pytest.mark.timeout(660)
def test_107_bpm_and_first_beat(server, run_worker, tmp_path):
    source = tmp_path / 'click.wav'
    # A 10 ms 1 kHz click every 60/107 seconds, starting at 0.25 seconds.
    expr = "if(gte(t,0.25)*lt(mod(t-0.25,60/107),0.01),0.8*sin(2*PI*1000*t),0)"
    ffmpeg('-f', 'lavfi', '-i', f"aevalsrc='{expr}':s=22050:d=8", source)
    server.job('music_analyze', {'source': server.add_blob('click.wav', source)})
    run_worker()
    action, payload = server.wait(timeout=600)
    assert action == 'complete', payload
    result = payload['result']
    assert abs(result['bpm'] - 107) <= 0.5
    assert abs(result['offset'] - 0.25) <= 1 / 60
    assert abs(result['beats'][0] - 0.25) <= 1 / 60
    assert result['bars'] == result['beats'][::result['beats_per_bar']]


@pytest.fixture
def ntsc_proxy(tmp_path):
    output = tmp_path / 'ntsc.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=128x72:r=30000/1001:d=1', '-vf', 'settb=1/30000,setpts=N*1001',
           '-vsync', '0', '-enc_time_base', '1:30000', '-c:v', 'libx264', '-preset', 'veryfast',
           '-video_track_timescale', '30000', '-movflags', '+faststart', output)
    frames = int(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-count_frames',
        '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', str(output)]))
    return output, frames


@pytest.mark.parametrize('offset', [-1, 0], ids=['last_frame', 'past_end'])
def test_one_frame_scene_at_proxy_end_gets_a_clip_and_thumbnail(server, run_worker, ntsc_proxy, offset):
    proxy, frames = ntsc_proxy
    start = frames + offset
    server.job('scene_clip', {'proxy': server.add_blob('proxy.mp4', proxy)},
               {'scene_id': 's_end', 'in_frame': start, 'out_frame': start + 1, 'height': 72, 'bitrate': '1M'})
    result = finish(server, run_worker)
    assert result['frames'] == 1
    assert server.blobs[result['thumb_key']][:2] == b'\xff\xd8'
    assert result['key'] == 'scene/s_end.job-1.mp4' and server.blobs[result['key']]


def test_remaking_a_scene_clip_or_proxy_writes_new_keys(server, run_worker, numbered):
    url = server.add_blob('source.mp4', numbered())
    run_worker()

    def make(job_id, kind, inputs, args):
        server.calls.clear()
        server.job(kind, inputs, args, job_id=job_id)
        action, payload = server.wait()
        assert action == 'complete', payload
        return payload['result']

    clip = {'scene_id': 's_1', 'in_frame': 0, 'out_frame': 30, 'height': 72}
    first, second = [make(job, 'scene_clip', {'proxy': url}, clip) for job in ('job-1', 'job-2')]
    assert first['key'] != second['key'] and first['thumb_key'] != second['thumb_key']
    first, second = [make(job, 'proxy', {'source': url}, {'height': 72}) for job in ('job-3', 'job-4')]
    assert first['key'] != second['key']


def test_scene_detect_single_mode_returns_the_whole_source_and_unknown_modes_fail(server, tmp_path):
    source = tmp_path / 'two-colors.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=128x72:r=30:d=1', '-f', 'lavfi', '-i', 'color=blue:s=128x72:r=30:d=1',
           '-filter_complex', '[0:v][1:v]concat=n=2:v=1', '-c:v', 'libx264', source)
    url = server.add_blob('two-colors.mp4', source)
    work = tmp_path / 'work'
    work.mkdir()
    ctx = JobContext(Config(), {'inputs': {'proxy': url}, 'args': {'detector': 'single'}}, work, threading.Event())
    assert scene_detect(ctx)['scenes'] == [{'in_frame': 0, 'out_frame': 60}]
    ctx.job['args'] = {'detector': 'unknown'}
    with pytest.raises(ValueError, match='unsupported scene detector'):
        scene_detect(ctx)


def test_scene_detect_lull_mode_cuts_inside_the_quiet_stretch_and_ignores_scene_change_arguments(server, tmp_path):
    source = tmp_path / 'lull.mp4'
    make_video(source, [('busy', 6), ('quiet', 2), ('busy', 6)])
    url = server.add_blob('lull.mp4', source)
    work = tmp_path / 'work'
    work.mkdir()
    args = {'detector': 'lull', 'min_scene': 3, 'max_scene': 30, 'adaptive_threshold': 2.5, 'min_scene_len': 15, 'same_picture': 0.65}
    ctx = JobContext(Config(), {'inputs': {'proxy': url}, 'args': args}, work, threading.Event())
    scenes = scene_detect(ctx)['scenes']
    assert len(scenes) == 2 and scenes[0]['in_frame'] == 0 and scenes[1]['out_frame'] == 14 * 30
    assert 6 * 30 <= scenes[0]['out_frame'] <= 8 * 30 and scenes[0]['out_frame'] == scenes[1]['in_frame'], scenes
