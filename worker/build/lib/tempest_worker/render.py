"""Render an edit/3 document into one mp4: parallel spans, concatenation, captions and sound."""
from functools import partial
import json
import time

from .parallel import run_parallel
from .render_audio import master, measure
from .render_video import Assets, Frame, SpanGraph, spans
from .textgen import Typesetter, caption_style, place_block

PRESETS = {
    'final': (['-preset', 'slow', '-crf', '17', '-maxrate', '18M', '-bufsize', '30M', '-profile:v', 'high',
               '-level', '4.2'], '320k'),
    'review': (['-preset', 'veryfast', '-crf', '23', '-maxrate', '6M', '-bufsize', '12M'], '192k'),
}


def sequence_length(doc):
    if doc['sequence'].get('length'):
        return doc['sequence']['length']
    items = [*doc['cuts'], *doc['audio']['clips'], *(cue for cues in doc['texts'].values() for cue in cues)]
    length = max((item['seq_out'] for item in items), default=0)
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


def captions(ctx, doc, lang, frame, total, warnings):
    typesetter = Typesetter(ctx.config.font_dirs, warnings)
    overlays = []
    for cue in doc['texts'].get(lang, []):
        if not cue['text'].strip() or cue['seq_in'] >= total or cue['seq_out'] <= cue['seq_in']:
            continue
        style = caption_style(doc, cue, warnings)
        canvas, margin, height = typesetter.block(cue['text'], style)
        image, x, y = place_block(canvas, margin, height, style, frame.scale_x, frame.scale_y)
        path = ctx.directory / f'caption{len(overlays):04d}.png'
        image.save(path)
        overlays.append({'path': path, 'x': x, 'y': y, 'w': image.width, 'h': image.height, 'style': style,
                         'start': cue['seq_in'], 'end': cue['seq_out']})
    return overlays


def caption_filters(overlay, frame, index, below, above):
    """Entrance and exit effects follow card2095; a slot duration in frames replaces the default time."""
    start, end = overlay['start'], overlay['end']
    length = frame.seconds(end - start)
    entrance = overlay['style']['anim_in'] or {'type': 'none'}
    leaving = overlay['style']['anim_out'] or {'type': 'none'}

    def duration(animation, default):
        return frame.seconds(animation['dur']) if animation.get('dur') else default

    steps, fade_in, slide = ['format=rgba'], 0, ''
    if entrance['type'] == 'fade':
        fade_in = duration(entrance, 0.12)
    elif entrance['type'] == 'pop':
        grow = duration(entrance, 0.18)
        steps.append(f"scale=w='2*trunc(iw*(1+0.24*pow(max(0,1-t/{grow:.6f}),2))/2)':h=-2:eval=frame")
        fade_in = 0.08
    elif entrance['type'] == 'slide':
        travel = duration(entrance, 0.35)
        slide = f'+{55 * frame.scale_y:.3f}*pow(max(0,1-(t-{frame.seconds(start):.6f})/{travel:.6f}),2)'
        fade_in = 0.12
    if fade_in:
        steps.append(f'fade=t=in:st=0:d={fade_in:.6f}:alpha=1')
    if leaving['type'] == 'fade':
        fade_out = duration(leaving, 0.18)
        steps.append(f'fade=t=out:st={max(0, length - fade_out):.6f}:d={fade_out:.6f}:alpha=1')
    steps += [f'settb={frame.time_base}', f'setpts=N+{start}', f'trim=end_pts={end}']
    center_x, center_y = overlay['x'] + overlay['w'] / 2, overlay['y'] + overlay['h'] / 2
    return [f'[{index}:v]{",".join(steps)}[c{index}]',
            f"{below}[c{index}]overlay=x='{center_x}-w/2':y='{center_y}-h/2{slide}':eval=frame:eof_action=pass{above}"]


def compose(ctx, picture, sound, overlays, frame, total, video_options):
    inputs, filters, current = ['-i', picture, '-i', sound], [], '[0:v]'
    for index, overlay in enumerate(overlays, 2):
        inputs += ['-loop', '1', '-framerate', frame.rate,
                   '-t', f'{frame.seconds(overlay["end"] - overlay["start"] + 1):.6f}', '-i', overlay['path']]
        filters += caption_filters(overlay, frame, index, current, f'[o{index}]')
        current = f'[o{index}]'
    filters.append(f'{current}trim=end_frame={total},format=yuv420p[v]')
    report = ctx.directory / 'progress.txt'
    output = ctx.directory / 'render.mp4'

    def advance():
        if report.exists():
            done = [line[6:] for line in report.read_text().splitlines() if line.startswith('frame=')]
            if done:
                ctx.progress = 0.7 + 0.25 * min(1.0, int(done[-1]) / total)

    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-progress', report, *inputs,
                 '-filter_complex', ';'.join(filters), '-map', '[v]', '-map', '1:a', '-r', frame.rate, '-c:v', 'libx264', *video_options, '-pix_fmt', 'yuv420p', '-c:a', 'copy',
                 '-movflags', '+faststart', output], on_poll=advance)
    return output


def render(ctx):
    started = time.monotonic()
    args = ctx.job['args']
    doc, output = args['doc'], args['output']
    sequence = doc['sequence']
    frame = Frame(output['w'], output['h'], sequence['w'], sequence['h'], sequence['fps']['num'], sequence['fps']['den'])
    video_options, audio_bitrate = PRESETS[output['preset']]
    total = sequence_length(doc)
    warnings = []
    if doc.get('slates'):
        warnings.append(f'slates are not rendered: {len(doc["slates"])}')
    assets = Assets(ctx, args['media'])
    overlays = captions(ctx, doc, output['lang'], frame, total, warnings)
    picture = picture_track(ctx, doc, frame, assets, total)
    sound = master(ctx, doc, assets, frame, total, audio_bitrate, warnings)
    ctx.progress = 0.7
    result = compose(ctx, picture, sound, overlays, frame, total, video_options)
    measured = json.loads(ctx.execute(['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries',
                                       'stream=nb_read_packets:format=duration', '-of', 'json', result], probe=True))
    loudness, peak = measure(ctx, result)
    ctx.progress = 0.97
    key = ctx.upload(args['key'], result, 'video/mp4')
    ctx.sample_memory()
    return {'key': key, 'duration': float(measured['format']['duration']),
            'frames': int(measured['streams'][0]['nb_read_packets']), 'w': frame.w, 'h': frame.h,
            'fps_num': frame.num, 'fps_den': frame.den, 'lufs': loudness, 'peak_dbtp': peak,
            'size': result.stat().st_size, 'max_rss_mb': round(ctx.peak_rss_kb / 1024, 1),
            'elapsed_sec': round(time.monotonic() - started, 3), 'warnings': list(dict.fromkeys(warnings))}
