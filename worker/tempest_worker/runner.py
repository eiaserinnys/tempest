"""HTTP job consumer and ownership-aware execution."""
from dataclasses import dataclass, field
import json
import logging
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

KINDS = ('probe', 'thumbs', 'proxy', 'scene_detect', 'scene_clip', 'music_analyze', 'render', 'prproj_parse', 'font_probe', 'peaks', 'audio_proxy')
NATIVE_THREAD_VARIABLES = ('OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS')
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
    render_parallel: int = 2
    font_dirs: tuple = ()
    ffmpeg_threads: int = 2
    heartbeat_interval: float = 30

    @classmethod
    def from_env(cls):
        default = cls()
        kinds = tuple(k.strip() for k in os.getenv('TEMPEST_WORKER_KINDS', ','.join(KINDS)).split(',') if k.strip())
        if not kinds or not set(kinds) <= set(KINDS):
            raise ValueError('TEMPEST_WORKER_KINDS contains unsupported kinds')
        render_parallel = int(os.getenv('TEMPEST_RENDER_PARALLEL', default.render_parallel))
        if render_parallel < 1:
            raise ValueError('TEMPEST_RENDER_PARALLEL must be at least 1')
        font_dirs = tuple(d for d in os.getenv('TEMPEST_FONT_DIR', '').split(':') if d)
        ffmpeg_threads = int(os.getenv('TEMPEST_FFMPEG_THREADS', default.ffmpeg_threads))
        if ffmpeg_threads < 1:
            raise ValueError('TEMPEST_FFMPEG_THREADS must be at least 1')
        heartbeat_interval = float(os.getenv('TEMPEST_HEARTBEAT_INTERVAL', default.heartbeat_interval))
        return cls(os.getenv('TEMPEST_SERVER_URL', default.server_url).rstrip('/'),
                   os.getenv('TEMPEST_WORKER_TOKEN', ''), os.getenv('TEMPEST_WORKER_ID', default.worker_id),
                   os.getenv('TEMPEST_FFMPEG', 'ffmpeg'), os.getenv('TEMPEST_FFPROBE', 'ffprobe'),
                   os.getenv('TEMPEST_CACHE_DIR') or None, kinds, render_parallel, font_dirs, ffmpeg_threads,
                   heartbeat_interval)


class Abandoned(Exception):
    pass


class Stop(threading.Event):
    discard_job = False

    def on_signal(self, signum, _frame):
        if signum == signal.SIGINT:
            self.discard_job = True
        self.set()


class JobContext:
    def __init__(self, config, job, directory, stop):
        self.config, self.job, self.directory, self.stop = config, job, Path(directory), stop
        self.lost = threading.Event()
        self.done = threading.Event()
        self.aborted = threading.Event()
        self.progress = 0.0
        self.children = set()
        self.children_lock = threading.Lock()
        self.peak_rss_kb = 0

    def check(self):
        if self.stop.is_set() or self.lost.is_set() or self.aborted.is_set():
            raise Abandoned()

    def post(self, action, body):
        path = f"/api/jobs/{quote(str(self.job['id']), safe='')}/{action}"
        return post(self.config, path, {'worker_id': self.config.worker_id, **body})

    def heartbeat(self):
        while not self.done.wait(self.config.heartbeat_interval):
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

    def execute(self, args, probe=False, log=False, on_poll=None, env=None):
        if not probe and '-threads' not in args:
            args = limit_threads(args, self.config.ffmpeg_threads)
        return self.execute_program(self.config.ffprobe if probe else self.config.ffmpeg, args, log, on_poll, env)

    def sample_memory(self):
        with self.children_lock:
            total = resident_kb(os.getpid(), 'VmRSS') + sum(resident_kb(pid, 'VmHWM') for pid in self.children)
            self.peak_rss_kb = max(self.peak_rss_kb, total)

    def execute_program(self, executable, args, log=False, on_poll=None, env=None):
        self.check()
        process = subprocess.Popen([executable, *map(str, args)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        with self.children_lock:
            self.children.add(process.pid)
        try:
            while True:
                try:
                    stdout, stderr = process.communicate(timeout=0.2)
                    break
                except subprocess.TimeoutExpired:
                    self.check()
                    self.sample_memory()
                    if on_poll:
                        on_poll()
            self.check()
            if process.returncode:
                raise RuntimeError(f'{Path(executable).name}: {stderr.decode(errors="replace")[-1500:]}')
            return stderr if log else stdout
        except BaseException:
            if process.poll() is None:
                process.terminate()
                try:
                    process.communicate(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.communicate()
            raise
        finally:
            with self.children_lock:
                self.children.discard(process.pid)

    def download(self, url, path):
        self.check()
        with urlopen(url, timeout=120) as response, open(path, 'wb') as stream:
            while chunk := response.read(1 << 20):
                self.check()
                stream.write(chunk)
        return path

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


def limit_threads(args, threads):
    """ffmpeg applies -threads per file, so each input decoder and the output encoder need their own."""
    option = ['-threads', str(threads)]
    inputs = [part for arg in args[:-1] for part in ([*option, arg] if arg == '-i' else [arg])]
    return [*inputs, *option, args[-1]]


def limit_native_threads(threads):
    for name in NATIVE_THREAD_VARIABLES:
        current = os.environ.get(name, '')
        if not (current.isdigit() and 1 <= int(current) <= threads):
            os.environ[name] = str(threads)


def resident_kb(pid, field_name):
    try:
        with open(f'/proc/{pid}/status', encoding='ascii', errors='replace') as stream:
            return next((int(line.split()[1]) for line in stream if line.startswith(field_name + ':')), 0)
    except OSError:
        return 0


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


def delegate_job(config, job, stop):
    child = subprocess.Popen([sys.executable, '-m', 'tempest_worker', 'job'], stdin=subprocess.PIPE,
                             env={**os.environ, 'TEMPEST_WORKER_ID': config.worker_id}, start_new_session=True)
    with child.stdin as stream:
        stream.write(json.dumps(job).encode())
    while child.poll() is None:
        if stop.is_set():
            if stop.discard_job:
                os.killpg(child.pid, signal.SIGTERM)
                child.wait()
            return
        time.sleep(0.2)
    if child.returncode:
        LOG.error('job process exited with %s: %s', child.returncode, job['id'])


def run(config, stop=None):
    if not config.token:
        raise ValueError('TEMPEST_WORKER_TOKEN is required')
    stop = stop or Stop()
    while not stop.is_set():
        try:
            response = post(config, '/api/jobs/claim', {'worker_id': config.worker_id, 'kinds': list(config.kinds)})
            if response and response.get('job'):
                delegate_job(config, response['job'], stop)
            else:
                stop.wait(1)
        except Exception:
            LOG.exception('claim failed')
            stop.wait(3)


def start_process():
    stop = Stop()
    signal.signal(signal.SIGTERM, stop.on_signal)
    signal.signal(signal.SIGINT, stop.on_signal)
    logging.basicConfig(level=logging.INFO)
    config = Config.from_env()
    limit_native_threads(config.ffmpeg_threads)
    return config, stop


def main():
    run(*start_process())


def run_delegated_job():
    config, stop = start_process()
    process_job(config, json.load(sys.stdin), stop)
