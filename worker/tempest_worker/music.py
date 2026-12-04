"""Beat grid extraction from signed audio sources."""
import json
import sys

import numpy as np
import librosa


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
    # Refine the onset times in the waveform, then fit the regular beat grid.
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
