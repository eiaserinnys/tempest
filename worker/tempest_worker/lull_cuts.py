"""Lull cuts: split battle footage where picture motion and impact sound die down together."""
import json
import subprocess
from dataclasses import dataclass

import numpy as np

CELL = 0.1
MOTION_FPS = 30
MOTION_SIZE = (160, 90)
SOUND_RATE = 22050
SOUND_SHARE = 0.1
SCALE_PERCENTILES = (5, 95)
SPAN_FLOOR = 0.5
LULL_DEPTH = 0.75
FLOOR_TOLERANCE = 0.02

MOTION_WEIGHT = 0.5
SMOOTH = 1.0
LULL_PERCENTILE = 35
MIN_LULL = 0.6
MIN_SCENE = 4.0
MAX_SCENE = 20.0


@dataclass
class LullAnalysis:
    fps: float
    duration: float
    motion: np.ndarray
    sound: np.ndarray
    activity: np.ndarray
    threshold: float
    lulls: list
    cuts: list
    params: dict

    @property
    def cell_times(self):
        return (np.arange(len(self.activity)) + 0.5) * CELL


def probe(path):
    result = subprocess.run(
        ['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
         'stream=avg_frame_rate,r_frame_rate:format=duration', '-of', 'json', str(path)],
        check=True, capture_output=True)
    info = json.loads(result.stdout)
    stream = info['streams'][0]
    rate = next(value for value in (stream['avg_frame_rate'], stream['r_frame_rate']) if value != '0/0')
    numerator, denominator = rate.split('/')
    return float(numerator) / float(denominator), float(info['format']['duration'])


def motion_curve(path, cells, duration, check, progress, threads):
    width, height = MOTION_SIZE
    size = width * height
    command = ['ffmpeg', '-v', 'error', '-nostdin'] + (['-threads', str(threads)] if threads else []) + [
        '-i', str(path), '-an', '-vf', f'fps={MOTION_FPS},scale={width}:{height},format=gray',
        '-f', 'rawvideo', '-']
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    totals, counts = np.zeros(cells), np.zeros(cells)
    expected = max(1, int(duration * MOTION_FPS))
    previous, index = None, 0
    try:
        while True:
            data = process.stdout.read(size)
            if len(data) < size:
                break
            frame = np.frombuffer(data, np.uint8).astype(np.int16)
            if previous is not None:
                cell = min(cells - 1, int(index / MOTION_FPS / CELL))
                totals[cell] += np.abs(frame - previous).mean()
                counts[cell] += 1
            previous, index = frame, index + 1
            if index % MOTION_FPS == 0:
                check()
                progress(SOUND_SHARE + (1 - SOUND_SHARE) * min(1.0, index / expected))
    finally:
        if process.poll() is None:
            process.kill()
        error = process.stderr.read().decode(errors='replace')
        process.wait()
        process.stdout.close()
        process.stderr.close()
    if process.returncode not in (0, None) and index == 0:
        raise RuntimeError(f'ffmpeg could not read {path}: {error.strip()}')
    return totals / np.maximum(counts, 1)


def sound_curve(path, cells, check, progress, threads):
    import librosa

    command = ['ffmpeg', '-v', 'error', '-nostdin'] + (['-threads', str(threads)] if threads else []) + [
        '-i', str(path), '-vn', '-ac', '1', '-ar', str(SOUND_RATE), '-f', 'f32le', '-']
    result = subprocess.run(command, capture_output=True)
    check()
    samples = np.frombuffer(result.stdout, np.float32)
    if len(samples) < SOUND_RATE // 10:
        return None
    hop = 512
    strength = librosa.onset.onset_strength(y=samples, sr=SOUND_RATE, hop_length=hop)
    cell_of = np.minimum(cells - 1, (np.arange(len(strength)) * hop / SOUND_RATE / CELL).astype(int))
    curve = np.bincount(cell_of, strength, cells) / np.maximum(np.bincount(cell_of, minlength=cells), 1)
    progress(SOUND_SHARE)
    return curve


def scaled(curve):
    low, high = np.percentile(curve, SCALE_PERCENTILES)
    span = max(high - low, SPAN_FLOOR * high)
    if span <= 1e-9:
        return np.zeros_like(curve)
    return np.clip(1 - (high - curve) / span, 0, 1)


def smoothed(curve, seconds):
    window = max(1, round(seconds / CELL))
    left = window // 2
    padded = np.pad(curve, (left, window - 1 - left), mode='edge')
    return np.convolve(padded, np.ones(window) / window, mode='valid')


def trough(activity, start, end):
    part = activity[start:end]
    bottoms = np.flatnonzero(part <= part.min() + FLOOR_TOLERANCE)
    return start + int(bottoms[len(bottoms) // 2])


def lull_spans(activity, threshold, min_cells):
    below = np.concatenate([[False], activity <= threshold, [False]])
    edges = np.flatnonzero(below[1:] != below[:-1])
    return [(int(start), int(end)) for start, end in zip(edges[::2], edges[1::2]) if end - start >= min_cells]


def drop_shallow_neighbours(candidates, activity, min_scene):
    kept = sorted(candidates)
    while True:
        gaps = [(b - a, i) for i, (a, b) in enumerate(zip(kept, kept[1:])) if (b - a) * CELL < min_scene]
        if not gaps:
            return kept
        _, i = min(gaps)
        kept.pop(i if activity[kept[i]] > activity[kept[i + 1]] else i + 1)


def split_long_scenes(cuts, activity, cells, min_scene, max_scene):
    margin = round(min_scene / CELL)
    limit = max_scene / CELL
    cuts = sorted(cuts)
    while True:
        edges = [0, *cuts, cells]
        long = [(a, b) for a, b in zip(edges, edges[1:]) if b - a > limit and b - a > 2 * margin]
        if not long:
            return cuts
        start, end = max(long, key=lambda scene: scene[1] - scene[0])
        cuts = sorted([*cuts, trough(activity, start + margin, end - margin + 1)])


def segment(motion, sound, motion_weight, smooth, lull_percentile, min_lull, min_scene, max_scene):
    cells = len(motion)
    scaled_motion = scaled(motion)
    scaled_sound = scaled(sound) if sound is not None else None
    weight = motion_weight if scaled_sound is not None else 1.0
    combined = weight * scaled_motion + ((1 - weight) * scaled_sound if scaled_sound is not None else 0)
    activity = smoothed(combined, smooth)
    flat = activity.max() - activity.min() < 1e-6
    threshold = min(float(np.percentile(activity, lull_percentile)), LULL_DEPTH * float(np.median(activity)))
    lulls = [] if flat else lull_spans(activity, threshold, round(min_lull / CELL))
    margin = round(min_scene / CELL)
    candidates = [trough(activity, start, end) for start, end in lulls]
    candidates = [cell for cell in candidates if margin <= cell <= cells - margin]
    cuts = split_long_scenes(drop_shallow_neighbours(candidates, activity, min_scene), activity, cells,
                             min_scene, max_scene)
    return scaled_motion, scaled_sound, activity, threshold, lulls, cuts


def analyze(path, *, motion_weight=MOTION_WEIGHT, smooth=SMOOTH, lull_percentile=LULL_PERCENTILE,
            min_lull=MIN_LULL, min_scene=MIN_SCENE, max_scene=MAX_SCENE, check=None, progress=None, threads=None):
    check = check or (lambda: None)
    progress = progress or (lambda fraction: None)
    fps, duration = probe(path)
    cells = max(1, int(np.ceil(duration / CELL)))
    sound = sound_curve(path, cells, check, progress, threads)
    motion = motion_curve(path, cells, duration, check, progress, threads)
    params = dict(motion_weight=motion_weight, smooth=smooth, lull_percentile=lull_percentile,
                  min_lull=min_lull, min_scene=min_scene, max_scene=max_scene)
    motion, sound, activity, threshold, lulls, cuts = segment(motion, sound, **params)
    progress(1.0)
    return LullAnalysis(
        fps=fps, duration=duration, motion=motion,
        sound=sound if sound is not None else np.zeros(cells),
        activity=activity, threshold=threshold,
        lulls=[(start * CELL, end * CELL) for start, end in lulls],
        cuts=[cell * CELL for cell in cuts], params=params)


def detect_lull_cuts(path, *, motion_weight=MOTION_WEIGHT, smooth=SMOOTH, lull_percentile=LULL_PERCENTILE,
                     min_lull=MIN_LULL, min_scene=MIN_SCENE, max_scene=MAX_SCENE,
                     check=None, progress=None, threads=None):
    """Return the first frame of every scene after the first one, like scene_cuts.detect_cuts."""
    result = analyze(path, motion_weight=motion_weight, smooth=smooth, lull_percentile=lull_percentile,
                     min_lull=min_lull, min_scene=min_scene, max_scene=max_scene,
                     check=check, progress=progress, threads=threads)
    total = round(result.duration * result.fps)
    frames = (round(cut * result.fps) for cut in result.cuts)
    return sorted({frame for frame in frames if 0 < frame < total})
