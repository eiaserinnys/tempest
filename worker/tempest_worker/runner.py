"""HTTP job consumer and ownership-aware execution."""
from dataclasses import dataclass, field
import json
import logging
import os
from pathlib import Path
import signal
import socket
import subprocess
import tempfile
import threading
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

HEARTBEAT_INTERVAL = 30
KINDS = ('probe', 'thumbs', 'proxy', 'scene_detect', 'scene_clip', 'music_analyze')
LOG = logging.getLogger(__name__)


@dataclass
class Config:
    server_url: str = 'http://127.0.0.1:3125'
    token: str = ''
    worker_id: str = field(default_factory=lambda: f'{socket.gethostname()}-{os.getpid()}')
    ffmpeg: str = 'ffmpeg'
    ffprobe: str = 'ffprobe'
    cache_dir: str = None
    kinds: tuple = KINDS

    @classmethod
    def from_env(cls):
        default = cls()
        kinds = tuple(k.strip() for k in os.getenv('TEMPEST_WORKER_KINDS', ','.join(KINDS)).split(',') if k.strip())
        if not kinds or not set(kinds) <= set(KINDS):
            raise ValueError('TEMPEST_WORKER_KINDS contains unsupported kinds')
        return cls(os.getenv('TEMPEST_SERVER_URL', default.server_url).rstrip('/'),
                   os.getenv('TEMPEST_WORKER_TOKEN', ''), os.getenv('TEMPEST_WORKER_ID', default.worker_id),
                   os.getenv('TEMPEST_FFMPEG', 'ffmpeg'), os.getenv('TEMPEST_FFPROBE', 'ffprobe'),
                   os.getenv('TEMPEST_CACHE_DIR') or None, kinds)


class Abandoned(Exception):
    pass


class JobContext:
    def __init__(self, config, job, directory, stop):
        self.config, self.job, self.directory, self.stop = config, job, Path(directory), stop
        self.lost = threading.Event()
        self.done = threading.Event()
        self.progress = 0.0

    def check(self):
        if self.stop.is_set() or self.lost.is_set():
            raise Abandoned()

    def post(self, action, body):
        path = f"/api/jobs/{quote(str(self.job['id']), safe='')}/{action}"
        return post(self.config, path, {'worker_id': self.config.worker_id, **body})

    def heartbeat(self):
        while not self.done.wait(HEARTBEAT_INTERVAL):
            if self.stop.is_set():
                return
            try:
                self.post('heartbeat', {'progress': self.progress})
            except HTTPError as exc:
                if exc.code == 409:
                    self.lost.set()
                    return
                LOG.warning('heartbeat failed: HTTP %s', exc.code)
            except OSError as exc:
                LOG.warning('heartbeat failed: %s', exc)

    def execute(self, args, probe=False):
        return self.execute_program(self.config.ffprobe if probe else self.config.ffmpeg, args)

    def execute_program(self, executable, args):
        self.check()
        process = subprocess.Popen([executable, *map(str, args)], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            while True:
                try:
                    stdout, stderr = process.communicate(timeout=0.2)
                    break
                except subprocess.TimeoutExpired:
                    self.check()
            self.check()
            if process.returncode:
                raise RuntimeError(f'{Path(executable).name}: {stderr.decode(errors="replace")[-1500:]}')
            return stdout
        except BaseException:
            if process.poll() is None:
                process.terminate()
                try:
                    process.communicate(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.communicate()
            raise

    def upload(self, key, path, content_type='application/octet-stream'):
        self.check()
        target = self.post('put-url', {'key': key})
        self.check()
        ctx = self

        class CheckedStream:
            def __init__(self, stream):
                self.stream = stream

            def read(self, size=-1):
                ctx.check()
                return self.stream.read(size)

        with open(path, 'rb') as stream:
            req = Request(target['url'], data=CheckedStream(stream), method='PUT', headers={
                'Content-Type': content_type, 'Content-Length': str(os.fstat(stream.fileno()).st_size)})
            with urlopen(req, timeout=120) as response:
                response.read()
        self.check()
        return target['key']


def post(config, path, payload):
    req = Request(config.server_url + path, data=json.dumps(payload).encode(), method='POST', headers={
        'Authorization': f'Bearer {config.token}', 'Content-Type': 'application/json'})
    with urlopen(req, timeout=30) as response:
        data = response.read()
        return json.loads(data) if data else None


def process_job(config, job, stop):
    from .media import handle

    with tempfile.TemporaryDirectory(prefix='tempest-', dir=config.cache_dir) as directory:
        ctx = JobContext(config, job, directory, stop)
        heartbeat = threading.Thread(target=ctx.heartbeat, daemon=True)
        heartbeat.start()
        try:
            result = handle(ctx)
            ctx.check()
            ctx.post('complete', {'result': result})
        except Abandoned:
            LOG.info('job abandoned: %s', job['id'])
        except Exception as exc:
            if not (ctx.lost.is_set() or stop.is_set()):
                try:
                    ctx.post('fail', {'error': str(exc)[:2000] or type(exc).__name__})
                except Exception:
                    LOG.exception('could not report job failure')
        finally:
            ctx.done.set()
            heartbeat.join()


def run(config, stop=None):
    if not config.token:
        raise ValueError('TEMPEST_WORKER_TOKEN is required')
    stop = stop or threading.Event()
    while not stop.is_set():
        try:
            response = post(config, '/api/jobs/claim', {'worker_id': config.worker_id, 'kinds': list(config.kinds)})
            if response and response.get('job'):
                process_job(config, response['job'], stop)
            else:
                stop.wait(1)
        except Exception:
            LOG.exception('claim failed')
            stop.wait(3)


def main():
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    logging.basicConfig(level=logging.INFO)
    run(Config.from_env(), stop)
