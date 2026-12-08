import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

import pytest


class FakeServer:
    def __init__(self):
        self.jobs = []
        self.calls = []
        self.blobs = {}
        self.heartbeat_status = 200
        self.delay_get = 0
        self.downloading = threading.Event()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def send(self, code, body=b'', content_type='application/json', extra=None):
                self.send_response(code)
                self.send_header('Content-Type', content_type)
                self.send_header('Content-Length', str(len(body)))
                for key, value in (extra or {}).items():
                    self.send_header(key, value)
                self.end_headers()
                try:
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def do_GET(self):
                outer.downloading.set()
                if outer.delay_get:
                    time.sleep(outer.delay_get)
                data = outer.blobs[unquote(self.path[6:])]
                start, end = 0, len(data) - 1
                header = self.headers.get('Range')
                if header:
                    span = header.removeprefix('bytes=').split('-')
                    start = int(span[0] or 0)
                    end = min(int(span[1]) if span[1] else end, end)
                self.send(206 if header else 200, data[start:end + 1], 'application/octet-stream',
                          {'Accept-Ranges': 'bytes', 'Content-Range': f'bytes {start}-{end}/{len(data)}'} if header else {})

            def do_PUT(self):
                data = self.rfile.read(int(self.headers['Content-Length']))
                key = unquote(self.path[5:])
                outer.blobs[key] = data
                outer.calls.append(('put', key))
                self.send(200)

            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                action = self.path.rsplit('/', 1)[-1]
                outer.calls.append((action, payload))
                assert self.headers.get('Authorization') == 'Bearer test-token'
                if action == 'claim':
                    if not outer.jobs:
                        self.send(204)
                        return
                    response = {'job': outer.jobs.pop(0)}
                elif action == 'heartbeat':
                    self.send(outer.heartbeat_status, b'{}')
                    return
                elif action == 'put-url':
                    # Return a different key to ensure the worker uses the confirmed key.
                    key = payload['key']
                    response = {'url': outer.url + '/put/' + key, 'key': key}
                else:
                    response = {'ok': True}
                self.send(200, json.dumps(response).encode())

        self.httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.url = f'http://127.0.0.1:{self.httpd.server_port}'
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def add_blob(self, key, data):
        self.blobs[key] = data if isinstance(data, bytes) else Path(data).read_bytes()
        return self.url + '/blob/' + key

    def job(self, kind, inputs, args=None, job_id='job-1'):
        self.jobs.append({'id': job_id, 'kind': kind, 'media_id': 'media-1',
                          'project_id': 'project-1', 'args': args or {}, 'inputs': inputs})

    def wait(self, actions=('complete', 'fail'), timeout=50):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            for action, payload in self.calls:
                if action in actions:
                    return action, payload
            time.sleep(0.05)
        raise AssertionError(f'worker did not finish: {self.calls}')

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join()


@pytest.fixture
def server():
    fake = FakeServer()
    yield fake
    fake.close()


@pytest.fixture
def run_worker(server, tmp_path):
    processes = []

    def run(start_new_session=False, **overrides):
        env = dict(os.environ, TEMPEST_SERVER_URL=server.url, TEMPEST_WORKER_TOKEN='test-token',
                   TEMPEST_WORKER_ID='worker-1', TEMPEST_CACHE_DIR=str(tmp_path), **overrides)
        process = subprocess.Popen([sys.executable, '-m', 'tempest_worker', 'run'], env=env,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                   start_new_session=start_new_session)
        processes.append(process)
        return process

    yield run
    for process in processes:
        if process.poll() is None:
            process.send_signal(signal.SIGINT)
        process.communicate(timeout=15)


def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', *map(str, args)], check=True)


def tagged_bt709(source):
    output = source.with_name(f'bt709_{source.name}')
    ffmpeg('-i', source, '-c', 'copy', '-bsf:v',
           'h264_metadata=video_full_range_flag=0:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1', output)
    return output


@pytest.fixture
def numbered(tmp_path):
    def make(vfr=False):
        output = tmp_path / ('vfr.mp4' if vfr else 'cfr.mp4')
        # Eight large black/white cells encode the frame number without font rendering.
        expression = "if(lt(Y,24),if(mod(floor(N/pow(2,floor(X/16))),2),235,16),80)"
        filters = f"geq=lum='{expression}':cb=128:cr=128"
        if vfr:
            filters += ",settb=1/60000,setpts='N*1000+floor(N/3)*500'"
        ffmpeg('-f', 'lavfi', '-i', 'color=black:s=128x72:r=60:d=1.5', '-vf', filters,
               '-vsync', '0', '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p',
               *(['-enc_time_base', '1:60000', '-bsf:v', 'setts=duration=1/60/TB'] if vfr else []), output)
        return output
    return make


def frame_numbers(path):
    result = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-vsync', '0',
                             '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], check=True, capture_output=True)
    # Input and test proxy preserve 128x72 when height is requested explicitly.
    size = 128 * 72
    return [sum((result.stdout[pos + 8 * 128 + bit * 16 + 8] > 128) << bit for bit in range(8))
            for pos in range(0, len(result.stdout), size)]
