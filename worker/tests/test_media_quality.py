import json
import subprocess

import numpy as np
import pytest

from conftest import ffmpeg
from test_media import finish


@pytest.fixture
def fractional_source(tmp_path):
    source = tmp_path / 'fractional.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=60000/1001:d=2',
           '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
           '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source)
    return source


def video_frames(path, count):
    raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(path), '-map', '0:v:0',
                                   '-frames:v', str(count), '-vsync', '0', '-f', 'rawvideo',
                                   '-pix_fmt', 'gray', '-'])
    return np.frombuffer(raw, dtype=np.uint8).reshape(-1, 720 * 1280).astype(np.float32)


def frame_psnr(source, output, count):
    original, encoded = video_frames(source, count), video_frames(output, count)
    assert len(original) == len(encoded) == count
    error = np.mean((original - encoded) ** 2, axis=1)
    return 10 * np.log10(255 ** 2 / np.maximum(error, 1e-10))


def metadata(path):
    return json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_streams',
                                                '-show_frames', '-select_streams', 'v:0',
                                                '-of', 'json', str(path)]))


@pytest.mark.timeout(150)
def test_fractional_proxy_preserves_opening_frames(server, run_worker, fractional_source, tmp_path):
    server.job('proxy', {'source': server.add_blob('source.mp4', fractional_source)}, {'height': 720})
    result = finish(server, run_worker)
    proxy = tmp_path / 'proxy.mp4'
    proxy.write_bytes(server.blobs[result['key']])
    source_info, proxy_info = metadata(fractional_source), metadata(proxy)
    assert result['frames'] == len(source_info['frames']) == len(proxy_info['frames'])
    assert [f['best_effort_timestamp_time'] for f in source_info['frames']] == [
        f['best_effort_timestamp_time'] for f in proxy_info['frames']]
    assert (result['width'], result['height']) == (1280, 720)
    assert b'audio' in subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
                                                'stream=codec_type', '-of', 'csv=p=0', str(proxy)])
    psnr = frame_psnr(fractional_source, proxy, 15)
    print(f'proxy level={proxy_info["streams"][0]["level"]} first15_psnr={psnr.tolist()}')
    assert min(psnr) >= 30


@pytest.mark.timeout(150)
def test_fractional_scene_preserves_first_frame(server, run_worker, fractional_source, tmp_path):
    server.job('scene_clip', {'proxy': server.add_blob('proxy.mp4', fractional_source)},
               {'scene_id': 'synthetic', 'in_frame': 0, 'out_frame': 60, 'height': 720})
    result = finish(server, run_worker)
    clip = tmp_path / 'scene.mp4'
    clip.write_bytes(server.blobs[result['key']])
    source_info, clip_info = metadata(fractional_source), metadata(clip)
    assert [f['best_effort_timestamp_time'] for f in source_info['frames'][:60]] == [
        f['best_effort_timestamp_time'] for f in clip_info['frames']]
    assert (clip_info['streams'][0]['width'], clip_info['streams'][0]['height']) == (1280, 720)
    assert b'audio' in subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
                                                'stream=codec_type', '-of', 'csv=p=0', str(clip)])
    psnr = frame_psnr(fractional_source, clip, 1)
    print(f'scene first_psnr={psnr[0]}')
    assert result['frames'] == 60
    assert psnr[0] >= 30


@pytest.mark.timeout(150)
def test_dotted_eighth_accents_keep_quarter_note_tempo(server, run_worker, tmp_path):
    from scipy.io import wavfile

    sr, duration = 22050, 16
    samples = np.zeros(sr * duration)
    tone = np.sin(2 * np.pi * 1000 * np.arange(int(sr * 0.012)) / sr) * np.hanning(int(sr * 0.012))
    for step, amplitude in [(60 / 88, 1), (60 / 88 * 0.75, 0.4)]:
        for time in np.arange(0.25, duration - 0.1, step):
            index = round(time * sr)
            samples[index:index + len(tone)] += amplitude * tone
    samples /= np.max(np.abs(samples))
    source = tmp_path / 'rhythm.wav'
    wavfile.write(source, sr, (samples * 30000).astype(np.int16))
    server.job('music_analyze', {'source': server.add_blob('rhythm.wav', source)})
    run_worker()
    action, payload = server.wait(timeout=120)
    assert action == 'complete', payload
    result = payload['result']
    print(f'synthetic bpm={result["bpm"]}')
    assert abs(result['bpm'] - 88) <= 1
