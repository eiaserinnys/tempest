"""Beat grid extraction from signed audio sources."""
import json
import sys

import numpy as np
import librosa


def select_tempo(onset, tempo, sr, hop):
    window = round(0.07 * sr / hop)
    smoothed = np.convolve(onset, np.ones(2 * window + 1) / (2 * window + 1), mode='same')
    frames = np.arange(len(smoothed))
    scores = []
    for factor in (0.5, 2 / 3, 0.75, 1, 4 / 3, 1.5, 2):
        candidate = tempo * factor
        if factor != 1 and not 60 <= candidate <= 200:
            continue
        period = 60 / candidate * sr / hop
        phases = np.arange(96)[:, None] * period / 96
        positions = phases + np.arange(max(1, int(len(onset) / period) - 1))[None, :] * period
        beats = np.interp(positions, frames, smoothed, left=0, right=0).mean(axis=1)
        between = np.interp(positions + period / 2, frames, smoothed, left=0, right=0).mean(axis=1)
        scores.append((candidate, float(np.max(beats - between))))
    original_score = next(score for candidate, score in scores if candidate == tempo)
    candidate, score = max(scores, key=lambda item: item[1])
    return candidate if score > original_score * 1.05 else tempo


def analyze(ctx):
    path = ctx.directory / 'audio.wav'
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', ctx.job['inputs']['source'],
                 '-vn', '-ac', '1', '-ar', '22050', '-c:a', 'pcm_s16le', path])
    output = ctx.execute_program(sys.executable, ['-m', 'tempest_worker.music', path])
    return json.loads(output)


def analyze_file(path):
    samples, sr = librosa.load(path, sr=22050, mono=True)
    if not len(samples) or np.max(np.abs(samples)) < 1e-6:
        raise ValueError('audio has no detectable beats')
    hop = 128
    onset = librosa.onset.onset_strength(y=samples, sr=sr, hop_length=hop)
    tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset, sr=sr, hop_length=hop, trim=False)
    tempo = float(np.asarray(tempo).reshape(-1)[0])
    onsets = librosa.onset.onset_detect(onset_envelope=onset, sr=sr, hop_length=hop)
    if not len(beat_frames) or not len(onsets) or tempo <= 0:
        raise ValueError('audio has no detectable beats')
    tempo = select_tempo(onset, tempo, sr, hop)
    peaks = []
    threshold = max(float(np.max(np.abs(samples))) * 0.025, 1e-5)
    for frame in onsets:
        at = int(frame * hop)
        lo = max(0, at - int(0.08 * sr))
        hi = min(len(samples), at + hop)
        active = np.flatnonzero(np.abs(samples[lo:hi]) >= threshold)
        if len(active):
            peaks.append((lo + int(active[0])) / sr)
    if not peaks:
        raise ValueError('audio has no detectable onsets')
    period = 60 / tempo
    first = peaks[0]
    indices = np.rint((np.asarray(peaks) - first) / period).astype(int)
    valid = np.abs(np.asarray(peaks) - (first + indices * period)) < period * 0.15
    if np.count_nonzero(valid) >= 3 and len(set(indices[valid])) >= 3:
        slope, intercept = np.polyfit(indices[valid], np.asarray(peaks)[valid], 1)
        if abs(slope - period) < period * 0.1:
            period, first = float(slope), float(intercept)
    bpm = 60 / period
    beats = [round(first + i * period, 6) for i in range(max(0, int((len(samples) / sr - first) / period) + 1))]
    return {'bpm': bpm, 'offset': first, 'beats': beats, 'bars': beats[::4], 'beats_per_bar': 4}


if __name__ == '__main__':
    print(json.dumps(analyze_file(sys.argv[1])))
