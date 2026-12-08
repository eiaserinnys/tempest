import pytest

from conftest import ffmpeg


def peaks_of(server, run_worker, path):
    server.job('peaks', {'source': server.add_blob(path.name, path)})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    assert payload['result']['interval'] == 0.05
    return payload['result']['peaks']


def tone(expression, duration):
    return ('-f', 'lavfi', '-i', f"aevalsrc='{expression}':s=48000:d={duration}")


def test_bins_keep_the_level_and_the_partial_tail(server, run_worker, tmp_path):
    source = tmp_path / 'mono.wav'
    ffmpeg(*tone('if(lt(t,1),0.5,0.25)*sin(2*PI*1000*t)', 1.12), '-c:a', 'pcm_f32le', source)
    peaks = peaks_of(server, run_worker, source)
    assert len(peaks) == 23
    assert peaks[:20] == pytest.approx([0.5] * 20, abs=0.02)
    assert peaks[-1] == pytest.approx(0.25, abs=0.02)


def test_bins_take_the_loudest_channel(server, run_worker, tmp_path):
    source = tmp_path / 'stereo.wav'
    ffmpeg(*tone('0|0.8*sin(2*PI*1000*t)', 0.5), '-c:a', 'pcm_f32le', source)
    peaks = peaks_of(server, run_worker, source)
    assert peaks == pytest.approx([0.8] * 10, abs=0.02)


def test_video_without_audio_has_no_peaks(server, run_worker, numbered):
    assert peaks_of(server, run_worker, numbered()) == []
