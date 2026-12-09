"""Render an edit/3 document into one mp4: parallel spans, concatenation, captions and sound."""
from functools import partial
import json
import math
import time

from .parallel import run_parallel
from .render_audio import master, measure
from .render_video import Assets, Frame, SpanGraph, spans
from .textgen import font_environment

PRESETS = {
    'final': (['-preset', 'slow', '-crf', '17', '-profile:v', 'high'], (18000, 30000), '320k'),
    'review': (['-preset', 'veryfast', '-crf', '23'], (6000, 12000), '192k'),
}


def video_settings(preset, cap):
    options, (max_rate, buffer), audio_bitrate = PRESETS[preset]
    if cap and cap != max_rate:
        max_rate, buffer = cap, cap * 5 // 3
    return [*options, '-maxrate', f'{max_rate}k', '-bufsize', f'{buffer}k'], audio_bitrate


def sequence_length(doc):
    if doc['sequence'].get('length'):
        return doc['sequence']['length']
    items = [*doc['cuts'], *doc['audio']['clips'], *(cue for cues in doc['texts'].values() for cue in cues)]
    grid = doc['markers'].get('beat_grid')
    fps = doc['sequence']['fps']
    slate_ends = [grid['offset_frame'] + math.floor(slate['slot']['to_marker'] * 60 * fps['num'] / (grid['bpm'] * fps['den']) + 0.5)
                  for slate in doc['slates']] if grid else []
    length = max([*(item['seq_out'] for item in items), *slate_ends], default=0)
    if length <= 0:
        raise ValueError('sequence is empty')
    return length


def picture_track(ctx, doc, frame, assets, total):
    commands, parts = [], []
    for index, (start, end, cuts) in enumerate(spans(doc['cuts'], total)):
        parts.append(ctx.directory / f'span{index:05d}.mp4')
        commands.append(SpanGraph(frame, assets, start, end).arguments(cuts, parts[-1]))
    run_parallel(ctx, [partial(ctx.execute, command) for command in commands], (0.0, 0.6))
    listing = ctx.directory / 'spans.txt'
    listing.write_text(''.join(f"file '{path.name}'\n" for path in parts), encoding='utf-8')
    output = ctx.directory / 'picture.mp4'
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listing,
                 '-c', 'copy', output])
    return output



def project_font_folders(ctx, fonts):
    folders = []
    for index, font in enumerate(fonts):
        folder = ctx.directory / 'project-fonts' / str(index)
        folder.mkdir(parents=True)
        ctx.download(ctx.job['inputs'][f"font:{font['id']}"], folder / font['name'])
        folders.append(folder)
    return folders


def output_rate(output, sequence):
    out = output.get('fps') or sequence.get('out_fps') or sequence['fps']
    return out['num'], out['den']


def output_frames(total, sequence, out_num, out_den):
    edit = sequence['fps']
    return -(-total * out_num * edit['den'] // (out_den * edit['num']))


def compose(ctx, picture, sound, ass, frame, total, video_options, warnings, sequence, grain, rgb_matrix):
    subtitles = ctx.directory / 'captions.ass'
    subtitles.write_text(ass, encoding='utf-8')
    env = font_environment(ctx, ass, warnings, project_font_folders(ctx, ctx.job['args'].get('fonts', [])))
    name = str(subtitles).replace('\\', '\\\\').replace(':', '\\:').replace("'", "'\\\\''")
    out_num, out_den = output_rate(ctx.job['args']['output'], sequence)
    count = output_frames(total, sequence, out_num, out_den)
    resample = f',settb={frame.time_base},setpts=N,fps={out_num}/{out_den}:round=up,trim=end_frame={count}' if out_num * frame.den != frame.num * out_den else ''
    noise = f'noise=alls={grain}:allf=t,' if grain else ''
    as_bt601 = ('setparams=colorspace=smpte170m,', 'setparams=colorspace=bt709,') if rgb_matrix == 'bt601' else ('', '')
    filters = f"[0:v]{noise}{as_bt601[0]}ass=filename='{name}',{as_bt601[1]}trim=end_frame={total}{resample},format=yuv420p[v]"

    report = ctx.directory / 'progress.txt'
    output = ctx.directory / 'render.mp4'

    def advance():
        if report.exists():
            done = [line[6:] for line in report.read_text().splitlines() if line.startswith('frame=')]
            if done:
                ctx.progress = 0.7 + 0.25 * min(1.0, int(done[-1]) / count)

    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-progress', report, '-i', picture, '-i', sound,
                 '-filter_complex', filters, '-map', '[v]', '-map', '1:a', '-r', f'{out_num}/{out_den}', '-c:v', 'libx264', *video_options, '-pix_fmt', 'yuv420p', '-c:a', 'copy',
                 '-movflags', '+faststart', output], on_poll=advance, env=env)
    return output


def render(ctx):
    started = time.monotonic()
    args = ctx.job['args']
    doc, output = args['doc'], args['output']
    sequence = doc['sequence']
    frame = Frame(output['w'], output['h'], sequence['w'], sequence['h'], sequence['fps']['num'], sequence['fps']['den'])
    video_options, audio_bitrate = video_settings(output['preset'], output.get('max_bitrate_kbps'))
    total = sequence_length(doc)
    warnings = []
    assets = Assets(ctx, args['media'], doc.get('rgb_matrix'))
    picture = picture_track(ctx, doc, frame, assets, total)
    sound = master(ctx, doc, assets, frame, total, audio_bitrate, warnings)
    ctx.progress = 0.7
    result = compose(ctx, picture, sound, args['ass'], frame, total, video_options, warnings, sequence, doc.get('grain'), doc.get('rgb_matrix'))
    out_num, out_den = output_rate(output, sequence)
    measured = json.loads(ctx.execute(['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries',
                                       'stream=nb_read_packets:format=duration', '-of', 'json', result], probe=True))
    loudness, peak = measure(ctx, result)
    ctx.progress = 0.97
    key = ctx.upload(args['key'], result, 'video/mp4')
    ctx.sample_memory()
    return {'key': key, 'duration': float(measured['format']['duration']),
            'frames': int(measured['streams'][0]['nb_read_packets']), 'w': frame.w, 'h': frame.h,
            'fps_num': out_num, 'fps_den': out_den, 'lufs': loudness, 'peak_dbtp': peak,
            'size': result.stat().st_size, 'max_rss_mb': round(ctx.peak_rss_kb / 1024, 1),
            'elapsed_sec': round(time.monotonic() - started, 3), 'warnings': list(dict.fromkeys(warnings))}
