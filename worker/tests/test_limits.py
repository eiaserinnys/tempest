import os
import threading

import pytest

from conftest import ffmpeg
from tempest_worker import runner, scene_cuts
from tempest_worker.media import scene_detect
from tempest_worker.runner import Config, JobContext

COMMAND = ['-y', '-i', 'first.mp4', '-i', 'second.wav', '-c:v', 'libx264', 'out.mp4']


def launched(monkeypatch, tmp_path, args, probe=False, **config):
    seen = []
    monkeypatch.setattr(JobContext, 'execute_program', lambda self, executable, command, *rest: seen.append(command))
    JobContext(Config(**config), {}, tmp_path, threading.Event()).execute(args, probe=probe)
    return seen[0]


@pytest.mark.parametrize('config, threads', [({}, '2'), ({'ffmpeg_threads': 3}, '3')])
def test_ffmpeg_limits_every_decoder_and_the_encoder(monkeypatch, tmp_path, config, threads):
    limit = ['-threads', threads]
    assert launched(monkeypatch, tmp_path, COMMAND, **config) == [
        '-y', *limit, '-i', 'first.mp4', *limit, '-i', 'second.wav', '-c:v', 'libx264', *limit, 'out.mp4']


def test_ffprobe_and_explicit_thread_options_are_left_alone(monkeypatch, tmp_path):
    chosen = ['-threads', '8', '-i', 'first.mp4', 'out.mp4']
    assert launched(monkeypatch, tmp_path, chosen) == chosen
    assert launched(monkeypatch, tmp_path, ['-show_streams', 'first.mp4'], probe=True) == ['-show_streams', 'first.mp4']


def test_thread_limit_comes_from_the_environment(monkeypatch):
    monkeypatch.delenv('TEMPEST_FFMPEG_THREADS', raising=False)
    assert Config.from_env().ffmpeg_threads == 2
    monkeypatch.setenv('TEMPEST_FFMPEG_THREADS', '5')
    assert Config.from_env().ffmpeg_threads == 5
    monkeypatch.setenv('TEMPEST_FFMPEG_THREADS', '0')
    with pytest.raises(ValueError, match='TEMPEST_FFMPEG_THREADS'):
        Config.from_env()


def test_worker_start_caps_native_math_threads(monkeypatch):
    monkeypatch.setenv('TEMPEST_FFMPEG_THREADS', '3')
    monkeypatch.setenv('OMP_NUM_THREADS', '16')
    monkeypatch.setenv('OPENBLAS_NUM_THREADS', '1')
    monkeypatch.setattr(runner, 'run', lambda config, stop: None)
    monkeypatch.setattr(runner.signal, 'signal', lambda *args: None)
    runner.main()
    assert (os.environ['OMP_NUM_THREADS'], os.environ['OPENBLAS_NUM_THREADS']) == ('3', '1')


def detect(server, tmp_path, **config):
    source = tmp_path / 'still.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=128x72:r=30:d=1', '-c:v', 'libx264', source)
    work = tmp_path / 'work'
    work.mkdir()
    job = {'inputs': {'proxy': server.add_blob('still.mp4', source)}, 'args': {}}
    return scene_detect(JobContext(Config(**config), job, work, threading.Event()))


def test_scene_detect_caps_opencv_threads(server, tmp_path):
    import cv2

    cv2.setNumThreads(8)
    detect(server, tmp_path, ffmpeg_threads=1)
    assert cv2.getNumThreads() == 1


def test_cuts_outside_the_video_still_leave_one_whole_scene(server, tmp_path, monkeypatch):
    monkeypatch.setattr(scene_cuts, 'detect_cuts', lambda *args, **kwargs: [0, 30, 45])
    assert detect(server, tmp_path) == {'scenes': [{'in_frame': 0, 'out_frame': 30}]}


def test_detector_that_reads_no_frame_reports_no_cut(tmp_path, monkeypatch):
    from scenedetect import SceneManager

    source = tmp_path / 'still.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=128x72:r=30:d=1', '-c:v', 'libx264', source)
    monkeypatch.setattr(SceneManager, 'get_scene_list', lambda self, *args, **kwargs: [])
    assert scene_cuts.detect_cuts(source) == []
