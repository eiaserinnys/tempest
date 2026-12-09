"""Media job handlers. Source inputs remain signed HTTP URLs."""
from fractions import Fraction
import json
from pathlib import Path

from .pts import presentation_table

ALPHA_PIXEL_FORMATS = ('yuva', 'argb', 'rgba', 'abgr', 'bgra', 'gbrap', 'ya')


def info(ctx, url, count=False):
    args = ['-v', 'error']
    if count:
        args += ['-count_frames']
    args += ['-show_streams', '-show_format', '-of', 'json', url]
    return json.loads(ctx.execute(args, probe=True))


def streams(metadata):
    video = next((s for s in metadata['streams'] if s['codec_type'] == 'video'), None)
    audio = next((s for s in metadata['streams'] if s['codec_type'] == 'audio'), None)
    return video, audio


def rate(video):
    for key in ('r_frame_rate', 'avg_frame_rate'):
        value = Fraction(video.get(key, '0/1'))
        if value > 0:
            return value.numerator, value.denominator
    raise ValueError('video frame rate unavailable')


def has_alpha(video):
    return bool(video) and video.get('pix_fmt', '').startswith(ALPHA_PIXEL_FORMATS)


def dimensions(ctx, path):
    video, _ = streams(info(ctx, str(path)))
    if not video.get('nb_frames'):
        video, _ = streams(info(ctx, str(path), count=True))
    return video


def probe(ctx):
    url = ctx.job['inputs']['source']
    metadata = info(ctx, url)
    video, audio = streams(metadata)
    alpha = has_alpha(video)
    format_name = metadata.get('format', {}).get('format_name', '')
    if any(x in format_name for x in ('image2', '_pipe')) and video and video.get('codec_name') in ('png', 'mjpeg', 'webp', 'bmp'):
        video = None
    duration = metadata.get('format', {}).get('duration') or (video or audio or {}).get('duration')
    result = {'duration': float(duration) if duration not in (None, 'N/A') else None,
              'width': None, 'height': None, 'fps_num': None, 'fps_den': None,
              'vfr': None, 'frames': None, 'codec': None, 'has_audio': audio is not None,
              'audio_codec': audio.get('codec_name') if audio else None,
              'sample_rate': int(audio['sample_rate']) if audio and audio.get('sample_rate') else None,
              'has_alpha': alpha}
    if video:
        table = presentation_table(url, video, ctx.execute)
        pts = table['pts']
        delta = [b - a for a, b in zip(pts, pts[1:])]
        # One-tick rounding in a fractional time base is still constant frame rate.
        vfr = bool(delta and max(delta) - min(delta) > 1)
        fps_num, fps_den = rate(video)
        path = ctx.directory / 'pts.json'
        path.write_text(json.dumps(table, separators=(',', ':')), encoding='utf-8')
        key = ctx.upload(f"pts/{ctx.job['media_id']}.{ctx.job['id']}.json", path, 'application/json')
        result.update(width=video['width'], height=video['height'], fps_num=fps_num,
                      fps_den=fps_den, vfr=vfr, frames=len(pts), codec=video.get('codec_name'), pts_key=key)
    return result


def thumbs(ctx):
    args = ctx.job['args']
    interval = args.get('interval', 1)
    pattern = str(ctx.directory / '%06d.jpg')
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', ctx.job['inputs']['source'],
                 '-vf', f'fps=1/{interval},scale=-2:180', '-start_number', '0', '-q:v', '3', pattern])
    files = sorted(ctx.directory.glob('*.jpg'))
    if not files:
        raise ValueError('no thumbnail frames')
    keys = []
    for index, path in enumerate(files):
        ctx.progress = index / len(files)
        keys.append(ctx.upload(f"thumb/{ctx.job['media_id']}/{ctx.job['id']}/{index * interval:06d}.jpg", path, 'image/jpeg'))
    prefix = keys[0].rsplit('/', 1)[0] + '/'
    if any(key.rsplit('/', 1)[0] + '/' != prefix for key in keys):
        raise ValueError('thumbnail keys do not share a prefix')
    return {'prefix': prefix, 'count': len(keys), 'interval': interval}


def proxy(ctx):
    args = ctx.job['args']
    url = ctx.job['inputs']['source']
    video, _ = streams(info(ctx, url))
    if not video:
        raise ValueError('source has no video')
    num, den = rate(video)
    height, bitrate, gop = args.get('height', 720), args.get('bitrate', '3M'), args.get('gop', 15)
    if has_alpha(video):
        extension = 'webm'
        encoding = ['-c:v', 'libvpx-vp9', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1',
                    '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-c:a', 'libopus']
    else:
        extension = 'mp4'
        encoding = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
                    '-c:a', 'aac', '-video_track_timescale', str(num), '-movflags', '+faststart']
    output = ctx.directory / f'proxy.{extension}'
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', url,
                 '-map', '0:v:0', '-map', '0:a:0?', '-vf',
                 f'scale=-2:{height},settb={den}/{num},setpts=N',
                 '-vsync', '0', '-enc_time_base', f'{den}:{num}', *encoding,
                 '-b:v', bitrate, '-g', str(gop), output])
    output_video = dimensions(ctx, output)
    frames = int(output_video.get('nb_read_frames') or output_video['nb_frames'])
    ctx.progress = 0.9
    key = ctx.upload(f"proxy/{ctx.job['media_id']}.{ctx.job['id']}.{extension}", output, f'video/{extension}')
    return {'key': key, 'width': output_video['width'], 'height': output_video['height'],
            'fps_num': num, 'fps_den': den, 'frames': frames}


def audio_proxy(ctx):
    output = ctx.directory / 'audio-proxy.m4a'
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', ctx.job['inputs']['source'],
                 '-map', '0:a:0', '-vn', '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', ctx.job['args'].get('bitrate', '192k'),
                 '-ar', '48000', '-ac', '2', '-movflags', '+faststart', output])
    ctx.progress = 0.9
    return {'key': ctx.upload(f"proxy/{ctx.job['media_id']}.{ctx.job['id']}.m4a", output, 'audio/mp4')}


def picture_cuts(ctx, video):
    from .scene_cuts import detect_cuts

    args = ctx.job['args']
    tuning = {key: args[key] for key in ('adaptive_threshold', 'min_scene_len', 'same_picture') if key in args}
    return detect_cuts(video, **tuning, check=ctx.check, threads=ctx.config.ffmpeg_threads,
                       progress=lambda fraction: setattr(ctx, 'progress', fraction))


LULL_TUNING = ('motion_weight', 'smooth', 'sound_smooth', 'min_prominence', 'dark_share', 'min_scene', 'max_scene')


def lull_cuts(ctx, video):
    from .lull_cuts import detect_lull_cuts

    args = ctx.job['args']
    tuning = {key: args[key] for key in LULL_TUNING if key in args}
    return detect_lull_cuts(video, **tuning, check=ctx.check, threads=ctx.config.ffmpeg_threads,
                            progress=lambda fraction: setattr(ctx, 'progress', fraction))


def no_cuts(ctx, video):
    return []


SCENE_DETECTORS = {'adaptive': picture_cuts, 'content': picture_cuts, 'lull': lull_cuts, 'single': no_cuts}


def scene_detect(ctx):
    detector = SCENE_DETECTORS.get(ctx.job['args'].get('detector', 'adaptive'))
    if detector is None:
        raise ValueError('unsupported scene detector')
    local = ctx.directory / 'scene-input.mp4'
    try:
        ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', ctx.job['inputs']['proxy'],
                     '-map', '0', '-c', 'copy', local])
        cuts = detector(ctx, local)
        video = dimensions(ctx, local)
        total = int(video.get('nb_read_frames') or video.get('nb_frames') or 0)
        ctx.check()
        if total <= 0:
            return {'scenes': []}
        inner = [cut for cut in cuts if 0 < cut < total]
        return {'scenes': [{'in_frame': start, 'out_frame': end}
                           for start, end in zip([0, *inner], [*inner, total])]}
    finally:
        local.unlink(missing_ok=True)


def nearest_frame_clip(ctx, url, start_time, frame_time, height, output, thumb):
    seek = max(0.0, start_time - 1.0)
    still = ctx.directory / 'nearest.png'
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-ss', f'{seek:.12f}', '-i', url,
                 '-t', f'{start_time - seek + frame_time / 2:.12f}', '-map', '0:v:0',
                 '-vf', f'scale=-2:{height}', '-vsync', '0', '-update', '1', still])
    if not still.exists():
        return
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', still, '-frames:v', '1',
                 '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output])
    ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', still, '-frames:v', '1', '-q:v', '3', thumb])


def scene_clip(ctx):
    args = ctx.job['args']
    start, end = int(args['in_frame']), int(args['out_frame'])
    if start < 0 or end <= start:
        raise ValueError('invalid scene frame range')
    url = ctx.job['inputs']['proxy']
    output, thumb = ctx.directory / 'scene.mp4', ctx.directory / 'scene.jpg'
    height = args.get('height', 360)
    video, _ = streams(info(ctx, url))
    num, den = rate(video)
    start_time, duration = start * den / num, (end - start) * den / num
    failure = ''
    try:
        ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-ss', f'{start_time:.12f}',
                     '-i', url, '-t', f'{duration:.12f}', '-map', '0:v:0', '-map', '0:a:0?',
                     '-vf', f"setpts=PTS-STARTPTS,scale=-2:{height}",
                     '-frames:v', str(end - start), '-vsync', '0', '-enc_time_base', f'{den}:{num}',
                     '-c:v', 'libx264', '-preset', 'veryfast',
                     '-b:v', args.get('bitrate', '1M'), '-c:a', 'aac', '-movflags', '+faststart', output])
        mid = (end - start) // 2
        ctx.execute(['-hide_banner', '-loglevel', 'error', '-y', '-i', output, '-vf', f"select='eq(n,{mid})'",
                     '-vsync', '0', '-frames:v', '1', '-q:v', '3', thumb])
    except RuntimeError as error:
        failure = f' after {error}'
    if not thumb.exists():
        nearest_frame_clip(ctx, url, start_time, den / num, height, output, thumb)
    missing = [path.name for path in (output, thumb) if not path.exists()]
    if missing:
        raise ValueError(f"scene_clip produced no {' or '.join(missing)} for frames [{start}, {end}){failure}")
    video = dimensions(ctx, output)
    frames = int(video.get('nb_read_frames') or video['nb_frames'])
    ctx.progress = 0.9
    stem = f"scene/{args['scene_id']}.{ctx.job['id']}"
    key = ctx.upload(f'{stem}.mp4', output, 'video/mp4')
    thumb_key = ctx.upload(f'{stem}.jpg', thumb, 'image/jpeg')
    return {'key': key, 'thumb_key': thumb_key, 'frames': frames}


def handle(ctx):
    if ctx.job['kind'] == 'music_analyze':
        from .music import analyze
        return analyze(ctx)
    if ctx.job['kind'] == 'render':
        from .render import render
        return render(ctx)
    if ctx.job['kind'] == 'prproj_parse':
        from .prproj import parse_job
        return parse_job(ctx)
    if ctx.job['kind'] == 'font_probe':
        from .fontinfo import probe_job
        return probe_job(ctx)
    if ctx.job['kind'] == 'peaks':
        from .peaks import peaks_job
        return peaks_job(ctx)
    handlers = {'probe': probe, 'thumbs': thumbs, 'proxy': proxy, 'audio_proxy': audio_proxy,
                'scene_detect': scene_detect, 'scene_clip': scene_clip}
    return handlers[ctx.job['kind']](ctx)
