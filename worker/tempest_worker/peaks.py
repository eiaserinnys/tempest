"""Audio peak job: the loudest absolute sample of each 0.05 s of the first audio stream."""
# 구간 계산은 hyperframes packages/studio-server/src/helpers/peakMap.ts (커밋 a14bd52, Apache License 2.0)를 참고했다.
import subprocess

import numpy as np

from .media import info, streams
from .runner import limit_threads

SAMPLE_RATE = 48000
BIN_FRAMES = 2400
READ_BINS = 20


def peaks_job(ctx):
    url = ctx.job['inputs']['source']
    _, audio = streams(info(ctx, url))
    return {'interval': BIN_FRAMES / SAMPLE_RATE,
            'peaks': decode_peaks(ctx, url, int(audio['channels'])) if audio else []}


def decode_peaks(ctx, url, channels):
    # No -ac: ffmpeg's channel mixing would lower the level that is being measured.
    args = limit_threads(['-v', 'error', '-nostdin', '-i', url, '-map', '0:a:0', '-vn', '-ar', str(SAMPLE_RATE),
                          '-f', 'f32le', '-'], ctx.config.ffmpeg_threads)
    bin_samples = BIN_FRAMES * channels
    errors = ctx.directory / 'peaks.log'
    peaks = []
    ctx.check()
    with errors.open('wb') as log:
        process = subprocess.Popen([ctx.config.ffmpeg, *args], stdout=subprocess.PIPE, stderr=log)
        try:
            # A buffered read is short only at the end, so every chunk starts on a bin boundary.
            while data := process.stdout.read(READ_BINS * bin_samples * 4):
                ctx.check()
                samples = np.abs(np.frombuffer(data, '<f4', len(data) // 4))
                loudest = np.maximum.reduceat(samples, np.arange(0, samples.size, bin_samples))
                peaks += [round(value, 4) for value in loudest.tolist()]
            process.wait()
        finally:
            # Close before waiting: communicate() would buffer everything ffmpeg still writes while it shuts down.
            process.stdout.close()
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
    ctx.check()
    if process.returncode:
        raise RuntimeError(f'ffmpeg: {errors.read_text(errors="replace")[-1500:]}')
    if not peaks:
        raise ValueError('audio stream has no samples')
    return peaks
