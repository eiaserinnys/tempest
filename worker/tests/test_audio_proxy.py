import json
import subprocess

from conftest import ffmpeg


def probe(path):
    return json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
        'stream=codec_type,codec_name,profile,sample_rate,channels:format=duration', '-of', 'json', str(path)]))


def test_audio_proxy_uploads_an_aac_copy_as_long_as_the_wav(server, run_worker, tmp_path):
    source = tmp_path / 'music.wav'
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3', source)
    server.job('audio_proxy', {'source': server.add_blob('music.wav', source)}, {'bitrate': '192k'})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    key = payload['result']['key']
    assert payload['result'] == {'key': key}
    assert key == 'proxy/media-1.job-1.m4a'
    output = tmp_path / 'copy.m4a'
    output.write_bytes(server.blobs[key])
    copy = probe(output)
    assert copy['streams'] == [{'codec_name': 'aac', 'profile': 'LC', 'codec_type': 'audio',
                                'sample_rate': '48000', 'channels': 2}]
    assert abs(float(copy['format']['duration']) - float(probe(source)['format']['duration'])) <= 0.05


def test_audio_proxy_takes_the_sound_of_a_video(server, run_worker, tmp_path):
    source = tmp_path / 'clip.mp4'
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
           '-c:v', 'libx264', '-c:a', 'aac', '-shortest', source)
    server.job('audio_proxy', {'source': server.add_blob('clip.mp4', source)}, {'bitrate': '192k'})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    key = payload['result']['key']
    assert key == 'proxy/media-1.job-1.m4a'
    output = tmp_path / 'copy.m4a'
    output.write_bytes(server.blobs[key])
    assert [stream['codec_type'] for stream in probe(output)['streams']] == ['audio']
