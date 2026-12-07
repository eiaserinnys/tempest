import threading
import time

import pytest


def test_claim_put_complete(server, run_worker, numbered):
    source = numbered()
    server.job('probe', {'source': server.add_blob('source.mp4', source)})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete'
    names = [name for name, _ in server.calls]
    assert names.index('claim') < names.index('put-url') < names.index('put') < names.index('complete')
    assert payload['result']['pts_key'] in server.blobs
    assert server.calls[0][1]['worker_id'] == 'worker-1'
    assert set(server.calls[0][1]['kinds']) == {'probe', 'thumbs', 'proxy', 'scene_detect', 'scene_clip', 'music_analyze',
                                                      'render', 'prproj_parse', 'font_probe', 'peaks'}


def test_processing_error_reports_fail(server, run_worker):
    server.job('probe', {'source': server.add_blob('bad', b'not a media file')})
    run_worker()
    action, payload = server.wait()
    assert action == 'fail' and payload['error']
    assert not any(name == 'complete' for name, _ in server.calls)


@pytest.mark.timeout(660)
def test_heartbeat_conflict_abandons_job(server, monkeypatch, tmp_path):
    from tempest_worker import runner

    server.heartbeat_status = 409
    server.delay_get = 1
    server.job('probe', {'source': server.add_blob('slow', b'not a media file')})
    monkeypatch.setattr(runner, 'HEARTBEAT_INTERVAL', 0.1)
    stop = threading.Event()
    thread = threading.Thread(target=runner.run, args=(runner.Config(server.url, 'test-token', 'worker-1', cache_dir=str(tmp_path)), stop))
    thread.start()
    try:
        server.wait(('heartbeat',), timeout=600)
        time.sleep(2)
        assert not any(name in ('complete', 'fail', 'put-url', 'put') for name, _ in server.calls)
    finally:
        stop.set()
        thread.join(timeout=10)
        assert not thread.is_alive()
