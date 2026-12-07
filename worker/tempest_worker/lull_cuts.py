"""Lull cuts: split battle footage at blackout starts and at valleys where picture motion and impact sound die down.

Cuts keep clear of effects: none lands inside a flash or glow burst, and a cut that sits right before one is pulled back."""
import json
import subprocess

import numpy as np
from scipy.ndimage import minimum_filter1d
from scipy.signal import find_peaks

CELL = 0.1
MOTION_FPS = 30
MOTION_SIZE = (160, 90)
MAX_SHIFT_SHARE = 4
SOUND_RATE = 22050
SOUND_HOP = 512
SOUND_SHARE = 0.1
SCALE_PERCENTILES = (5, 95)
SPAN_FLOOR = 0.5
FLOOR_TOLERANCE = 0.02
DARK_LEVEL = 24
DARK_MIN_SECONDS = 0.3
DARK_GAP_SECONDS = 0.5
DARK_START_EXCLUDED_SECONDS = 1.0
GLOW_LUMA = 188
VIVID_CHROMA = 50
VIVID_LUMA = 70
GLOW_SMOOTH = 0.2
EFFECT_FLOOR_SECONDS = 4.0
EFFECT_RATIO = 1.5
EFFECT_RISE = 0.015
EFFECT_GAP_SECONDS = 0.5
EFFECT_MIN_SECONDS = 0.2
EFFECT_LEAD_SECONDS = 0.5
ONSET_RISE = 0.6

MOTION_WEIGHT = 0.5
SMOOTH = 1.0
SOUND_SMOOTH = 2.0
MIN_PROMINENCE = 0.2
DARK_SHARE = 0.5
MIN_SCENE = 4.0
MAX_SCENE = 20.0

DARK, VALLEY, FORCED = 'dark', 'valley', 'forced'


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


def global_shift(previous_spectrum, spectrum, shape):
    """Whole-picture translation (dy, dx) with current[n] == previous[n - d], by FFT phase correlation."""
    cross = spectrum * np.conj(previous_spectrum)
    peak = np.fft.irfft2(cross / (np.abs(cross) + 1e-9), s=shape)
    shift = [int(i) for i in np.unravel_index(np.argmax(peak), shape)]
    shift = [i - size if i > size // 2 else i for i, size in zip(shift, shape)]
    if any(abs(i) > size // MAX_SHIFT_SHARE for i, size in zip(shift, shape)):
        return 0, 0
    return shift


def residual_motion(previous, current, dy, dx):
    height, width = current.shape
    now = current[max(dy, 0):height + min(dy, 0), max(dx, 0):width + min(dx, 0)]
    before = previous[max(-dy, 0):height + min(-dy, 0), max(-dx, 0):width + min(-dx, 0)]
    return float(np.abs(now.astype(np.int16) - before).mean())


def glow_share(luma, blue, red):
    """Share of pixels that are very bright or vividly coloured (effects, flashes)."""
    chroma = np.hypot(blue.astype(np.int16) - 128, red.astype(np.int16) - 128)
    return float(((luma >= GLOW_LUMA) | ((chroma >= VIVID_CHROMA) & (luma >= VIVID_LUMA))).mean())


def picture_curves(path, cells, duration, check, progress, threads):
    """Per 0.1 s cell: motion left after removing whole-picture shifts, near-black share and glow share."""
    width, height = MOTION_SIZE
    size = width * height
    command = ['ffmpeg', '-v', 'error', '-nostdin'] + (['-threads', str(threads)] if threads else []) + [
        '-i', str(path), '-an', '-vf', f'fps={MOTION_FPS},scale={width}:{height},format=yuv444p',
        '-f', 'rawvideo', '-']
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    motion, dark, glow = np.zeros(cells), np.zeros(cells), np.zeros(cells)
    motion_counts, frame_counts = np.zeros(cells), np.zeros(cells)
    window = np.outer(np.hanning(height), np.hanning(width))
    expected = max(1, int(duration * MOTION_FPS))
    previous, previous_spectrum, index = None, None, 0
    try:
        while True:
            data = process.stdout.read(3 * size)
            if len(data) < 3 * size:
                break
            planes = np.frombuffer(data, np.uint8).reshape(3, height, width)
            frame = planes[0]
            cell = min(cells - 1, int(index / MOTION_FPS / CELL))
            spectrum = np.fft.rfft2((frame - frame.mean()) * window)
            dark[cell] += (frame < DARK_LEVEL).mean()
            glow[cell] += glow_share(*planes)
            frame_counts[cell] += 1
            if previous is not None:
                shift = global_shift(previous_spectrum, spectrum, frame.shape)
                motion[cell] += min(residual_motion(previous, frame, 0, 0), residual_motion(previous, frame, *shift))
                motion_counts[cell] += 1
            previous, previous_spectrum, index = frame, spectrum, index + 1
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
    counts = np.maximum(frame_counts, 1)
    return motion / np.maximum(motion_counts, 1), dark / counts, glow / counts


def sound_curve(path, cells, check, progress, threads):
    import librosa

    command = ['ffmpeg', '-v', 'error', '-nostdin'] + (['-threads', str(threads)] if threads else []) + [
        '-i', str(path), '-vn', '-ac', '1', '-ar', str(SOUND_RATE), '-f', 'f32le', '-']
    result = subprocess.run(command, capture_output=True)
    check()
    samples = np.frombuffer(result.stdout, np.float32)
    if len(samples) < SOUND_RATE // 10:
        return None
    strength = librosa.onset.onset_strength(y=samples, sr=SOUND_RATE, hop_length=SOUND_HOP)
    cell_of = np.minimum(cells - 1, (np.arange(len(strength)) * SOUND_HOP / SOUND_RATE / CELL).astype(int))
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


def runs(mask):
    padded = np.concatenate([[False], mask, [False]])
    edges = np.flatnonzero(padded[1:] != padded[:-1])
    return [(int(start), int(end)) for start, end in zip(edges[::2], edges[1::2])]


def dark_spans(dark, share):
    spans = []
    for start, end in runs(dark >= share):
        if spans and start - spans[-1][1] <= round(DARK_GAP_SECONDS / CELL):
            spans[-1] = (spans[-1][0], end)
        else:
            spans.append((start, end))
    return [(start, end) for start, end in spans if end - start >= round(DARK_MIN_SECONDS / CELL)]


def split_long_scenes(chosen, allowed, cells, min_scene, max_scene):
    margin = round(min_scene / CELL)
    limit = max_scene / CELL
    unsplittable = set()
    while True:
        edges = [0, *sorted(chosen), cells]
        long = [(a, b) for a, b in zip(edges, edges[1:])
                if b - a > limit and b - a > 2 * margin and (a, b) not in unsplittable]
        if not long:
            return
        start, end = max(long, key=lambda scene: scene[1] - scene[0])
        if np.isfinite(allowed[start + margin:end - margin + 1]).any():
            chosen[trough(allowed, start + margin, end - margin + 1)] = (FORCED, None)
        else:
            unsplittable.add((start, end))


def effect_spans(glow):
    """Cell ranges where a flash or glow burst rises above the glow level of the surrounding seconds."""
    floor = minimum_filter1d(glow, round(EFFECT_FLOOR_SECONDS / CELL) + 1, mode='nearest')
    cells = glow >= np.maximum(EFFECT_RATIO * floor, floor + EFFECT_RISE)
    spans = []
    for start, end in runs(cells):
        if spans and start - spans[-1][1] <= round(EFFECT_GAP_SECONDS / CELL):
            spans[-1] = (spans[-1][0], end)
        else:
            spans.append((start, end))
    return [(start, end) for start, end in spans if end - start >= round(EFFECT_MIN_SECONDS / CELL)]


def motion_onsets(scaled_motion):
    """Zero-length spans at the cells where picture motion jumps up within half a second."""
    lead = round(EFFECT_LEAD_SECONDS / CELL)
    level = smoothed(scaled_motion, GLOW_SMOOTH)
    low = np.array([level[max(0, cell - lead):cell + 1].min() for cell in range(len(level))])
    return [(start, start) for start, _ in runs(level - low >= ONSET_RISE)]


def effect_target(cell, spans):
    """Where a cut wanted at `cell` may go: itself, half a second before an effect it touches, or nowhere."""
    lead = round(EFFECT_LEAD_SECONDS / CELL)
    for start, end in spans:
        if start - lead < cell <= start + lead:
            return start - lead
        if start + lead < cell < end:
            return None
    return cell


def segment(motion, sound, dark, glow, motion_weight, smooth, sound_smooth, min_prominence, dark_share, min_scene,
            max_scene):
    cells = len(motion)
    scaled_motion = scaled(motion)
    scaled_sound = scaled(smoothed(sound, sound_smooth)) if sound is not None else None
    weight = motion_weight if scaled_sound is not None else 1.0
    combined = weight * scaled_motion + ((1 - weight) * scaled_sound if scaled_sound is not None else 0)
    activity = smoothed(combined, smooth)
    spans = dark_spans(dark, dark_share)
    inside = np.zeros(cells, bool)
    for start, end in spans:
        inside[start:end] = True
    effects = sorted(effect_spans(smoothed(glow, GLOW_SMOOTH)) + motion_onsets(scaled_motion))
    protected = inside.copy()
    for start, end in effects:
        protected[max(0, start - round(EFFECT_LEAD_SECONDS / CELL)):end + 1] = True
    margin = round(min_scene / CELL)
    chosen = {start: (DARK, None) for start, _ in spans if start * CELL >= DARK_START_EXCLUDED_SECONDS}
    valleys, properties = find_peaks(-activity, prominence=min_prominence)
    for rank in np.argsort(-properties['prominences']):
        valley = int(valleys[rank])
        cell = None if inside[valley] else effect_target(valley, effects)
        if cell is None or inside[cell] or not margin <= cell <= cells - margin:
            continue
        if any(abs(cell - other) < margin for other in chosen):
            continue
        chosen[cell] = (VALLEY, float(properties['prominences'][rank]))
    split_long_scenes(chosen, np.where(protected, np.inf, activity), cells, min_scene, max_scene)
    return chosen


def detect_lull_cuts(path, *, motion_weight=MOTION_WEIGHT, smooth=SMOOTH, sound_smooth=SOUND_SMOOTH,
                     min_prominence=MIN_PROMINENCE, dark_share=DARK_SHARE, min_scene=MIN_SCENE,
                     max_scene=MAX_SCENE, check=None, progress=None, threads=None):
    """Return the first frame of every scene after the first one, like scene_cuts.detect_cuts."""
    check = check or (lambda: None)
    progress = progress or (lambda fraction: None)
    fps, duration = probe(path)
    cells = max(1, int(np.ceil(duration / CELL)))
    sound = sound_curve(path, cells, check, progress, threads)
    motion, dark, glow = picture_curves(path, cells, duration, check, progress, threads)
    chosen = segment(motion, sound, dark, glow, motion_weight=motion_weight, smooth=smooth, sound_smooth=sound_smooth,
                     min_prominence=min_prominence, dark_share=dark_share, min_scene=min_scene, max_scene=max_scene)
    progress(1.0)
    total = round(duration * fps)
    frames = (round(cell * CELL * fps) for cell in chosen)
    return sorted({frame for frame in frames if 0 < frame < total})
