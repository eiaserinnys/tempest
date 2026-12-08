"""Mix the sound clips and cut sound of an edit document and master them to its loudness target."""
from functools import partial
import json
import logging
from math import isfinite

from .parallel import run_parallel
from .render_video import seconds_of

SAMPLE_RATE = 48000
SILENCE_LUFS = -70.0
SILENCE_PEAK = -99.0
LIMITER_HEADROOM = 0.7
LOWEST_LIMIT = 0.0625
ATTEMPTS = 3
LOG = logging.getLogger(__name__)


def measure(ctx, path):
    log = ctx.execute(['-hide_banner', '-nostats', '-i', path, '-vn', '-af', 'loudnorm=print_format=json',
                       '-f', 'null', '-'], log=True).decode(errors='replace')
    stats = json.loads(log[log.rfind('{'):log.rfind('}') + 1])
    loudness, peak = float(stats['input_i']), float(stats['input_tp'])
    return (loudness if isfinite(loudness) else SILENCE_LUFS), (peak if isfinite(peak) else SILENCE_PEAK)


def tempo_filters(factor):
    steps = []
    while factor > 2:
        steps.append('atempo=2')
        factor /= 2
    while factor < 0.5:
        steps.append('atempo=0.5')
        factor /= 0.5
    if abs(factor - 1) > 1e-9:
        steps.append(f'atempo={factor:.9f}')
    return steps


def extract(ctx, url, clip, frame, path):
    atempo = clip.get('atempo') or 1
    length = frame.seconds(clip['seq_out'] - clip['seq_in']) * atempo
    filters = [f'aresample={SAMPLE_RATE}', 'aformat=channel_layouts=stereo', *tempo_filters(atempo)]
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-ss', f'{seconds_of(clip["src_in_t"]):.6f}',
                 '-t', f'{length:.6f}', '-i', url, '-vn', '-map', '0:a:0', '-af', ','.join(filters),
                 '-ar', SAMPLE_RATE, '-c:a', 'pcm_f32le', path])


def target_gain(ctx, clip, path):
    target = clip.get('target_lufs')
    if target is None:
        return 0
    loudness, _ = measure(ctx, path)
    if loudness <= SILENCE_LUFS:
        LOG.warning('sound clip %s is silent, loudness target %s LUFS not applied', clip['id'], target)
        return 0
    return target - loudness


def clip_filters(audio, clip, frame, gain):
    samples = round(frame.seconds(clip['seq_out'] - clip['seq_in']) * SAMPLE_RATE)
    steps = [f'apad=whole_len={samples}', f'atrim=end_sample={samples}']
    level = audio['tracks'].get(clip['track'], {}).get('level_db', 0) + (clip.get('level_db') or 0) + gain
    if level:
        steps.append(f'volume={level:.3f}dB')
    length = frame.seconds(clip['seq_out'] - clip['seq_in'])
    if clip.get('fade_in'):
        steps.append(f'afade=t=in:st=0:d={frame.seconds(clip["fade_in"]):.6f}')
    if clip.get('fade_out'):
        fade = frame.seconds(clip['fade_out'])
        steps.append(f'afade=t=out:st={max(0, length - fade):.6f}:d={fade:.6f}')
    delay = round(frame.seconds(clip['seq_in']) * 1000)
    steps.append(f'adelay={delay}|{delay}')
    for mute in audio['mutes']:
        if mute['track'] == clip['track']:
            steps.append(f"volume=0:enable='gte(t,{frame.seconds(mute['from']):.6f})*lt(t,{frame.seconds(mute['to']):.6f})'")
    return ','.join(steps)


def cut_sounds(doc, assets):
    return [{'media': cut['media'], 'seq_in': cut['seq_in'], 'seq_out': cut['seq_out'], 'src_in_t': cut['src_in_t'],
             'atempo': cut['speed'], 'level_db': cut['audio']['level_db'], 'track': None}
            for cut in doc['cuts']
            if cut.get('audio') and not assets.is_image(cut['media']) and assets.media[cut['media']]['probe'].get('has_audio')]


def audible(clip, total):
    return clip['seq_in'] < total and clip['seq_out'] > clip['seq_in']


def premix(ctx, doc, assets, frame, total, warnings):
    audio = doc['audio']
    clips = []
    for clip in audio['clips']:
        if clip.get('muted') or not audible(clip, total):
            continue
        if assets.media[clip['media']]['probe'].get('has_audio') is False:
            warnings.append(f'sound clip {clip["id"]} skipped: media has no audio')
            continue
        clips.append(clip)
    clips += [clip for clip in cut_sounds(doc, assets) if audible(clip, total)]
    parts = [ctx.directory / f'clip{index:04d}.wav' for index in range(len(clips))]
    run_parallel(ctx, [partial(extract, ctx, assets.url(clip['media']), clip, frame, path)
                       for clip, path in zip(clips, parts)], (0.6, 0.65))
    samples = round(frame.seconds(total) * SAMPLE_RATE)
    inputs, filters = [], []
    for index, (clip, path) in enumerate(zip(clips, parts)):
        inputs += ['-i', path]
        filters.append(f'[{index}:a]{clip_filters(audio, clip, frame, target_gain(ctx, clip, path))}[a{index}]')
    ending = f'apad=whole_len={samples},atrim=end_sample={samples}[out]'
    if not clips:
        inputs = ['-f', 'lavfi', '-i', f'anullsrc=r={SAMPLE_RATE}:cl=stereo']
        filters = [f'[0:a]atrim=end_sample={samples}[out]']
    elif len(clips) == 1:
        filters.append(f'[a0]{ending}')
    else:
        labels = ''.join(f'[a{index}]' for index in range(len(clips)))
        filters.append(f'{labels}amix=inputs={len(clips)}:duration=longest:normalize=0,{ending}')
    output = ctx.directory / 'premix.wav'
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', *inputs, '-filter_complex', ';'.join(filters),
                 '-map', '[out]', '-c:a', 'pcm_f32le', output])
    return output


def master(ctx, doc, assets, frame, total, bitrate, warnings):
    """Return an AAC file whose measured loudness and true peak follow doc.audio.target."""
    mixed = premix(ctx, doc, assets, frame, total, warnings)
    output = ctx.directory / 'audio.m4a'
    encode = ['-c:a', 'aac', '-b:a', bitrate, '-ar', SAMPLE_RATE, '-ac', '2', output]
    target = doc['audio']['target']
    loudness, _ = measure(ctx, mixed)
    if loudness <= SILENCE_LUFS:
        ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', mixed, *encode])
        return output
    gain = target['lufs'] - loudness
    ceiling = target['tp'] - LIMITER_HEADROOM
    for _ in range(ATTEMPTS):
        limit = min(1.0, max(LOWEST_LIMIT, 10 ** (ceiling / 20)))
        ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', mixed, '-af',
                     f'volume={gain:.3f}dB,alimiter=limit={limit:.6f}:attack=3:release=60:level=false', *encode])
        loudness, peak = measure(ctx, output)
        error, excess = target['lufs'] - loudness, peak - target['tp']
        if abs(error) <= 0.3 and excess <= 0:
            return output
        gain += error
        if excess > 0:
            ceiling -= excess + 0.2
    if abs(error) > 0.5 or excess > 0:
        warnings.append(f'loudness target missed: {loudness:.2f} LUFS, {peak:.2f} dBTP')
    return output
