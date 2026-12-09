"""Filter graphs for one span of the timeline, during which the set of visible cuts is constant."""
from dataclasses import dataclass
from math import ceil, floor
from pathlib import Path

from PIL import Image

SEEK_MARGIN = 0.5
BLUR_DEFAULTS = {'blur': 10, 'brightness': -0.18, 'saturation': 0.72}
IMAGE_SUFFIXES = {'PNG': '.png', 'JPEG': '.jpg', 'WEBP': '.webp', 'BMP': '.bmp'}
TO_BT709_TV = 'scale=out_color_matrix=bt709:out_range=tv,format=yuva444p'
RGB_AS_BT601_TV = 'scale=out_color_matrix=bt601:out_range=tv,format=yuva444p,setparams=colorspace=bt709'
RGB_CODECS = {'qtrle', 'png', 'apng', 'bmp', 'gif', 'tiff'}
SPAN_COLOUR = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709'


@dataclass(frozen=True)
class Frame:
    w: int
    h: int
    seq_w: int
    seq_h: int
    num: int
    den: int

    @property
    def rate(self):
        return f'{self.num}/{self.den}'

    @property
    def time_base(self):
        return f'{self.den}/{self.num}'

    @property
    def scale_x(self):
        return self.w / self.seq_w

    @property
    def scale_y(self):
        return self.h / self.seq_h

    def seconds(self, frames):
        return frames * self.den / self.num


def seconds_of(rational):
    return rational['num'] / rational['den']


class Assets:
    def __init__(self, ctx, media, rgb_matrix=None):
        self.ctx, self.media, self.rgb_matrix, self.images = ctx, media, rgb_matrix, {}

    def to_yuv(self, media_id):
        if self.rgb_matrix == 'bt601' and (self.media[media_id].get('probe') or {}).get('codec') in RGB_CODECS:
            return RGB_AS_BT601_TV
        return TO_BT709_TV

    def url(self, media_id):
        return self.ctx.job['inputs'][f'src:{media_id}']

    def is_image(self, media_id):
        return self.media[media_id]['kind'] == 'image'

    def image(self, media_id):
        if media_id not in self.images:
            path = Path(self.ctx.directory) / f'image{len(self.images)}'
            self.ctx.download(self.url(media_id), path)
            with Image.open(path) as picture:
                kind, size = picture.format, picture.size
            if kind not in IMAGE_SUFFIXES:
                raise ValueError(f'unsupported picture format: {kind}')
            named = path.with_suffix(IMAGE_SUFFIXES[kind])
            path.rename(named)
            self.images[media_id] = (named, size)
        return self.images[media_id]

    def size(self, media_id):
        if self.is_image(media_id):
            return self.image(media_id)[1]
        probe = self.media[media_id]['probe']
        return probe['width'], probe['height']


def spans(cuts, total):
    edges = sorted({0, total} | {edge for cut in cuts for edge in (cut['seq_in'], cut['seq_out']) if 0 < edge < total})
    for start, end in zip(edges, edges[1:]):
        tracks = {}
        for cut in cuts:
            if cut['seq_in'] <= start and cut['seq_out'] >= end:
                tracks[cut.get('track') or 1] = cut
        yield start, end, [tracks[number] for number in sorted(tracks)]


def crop_box(crop, source, rect):
    source_w, source_h = source
    aspect = rect[2] / rect[3]
    height = crop['h'] * source_h
    width = height * aspect
    if width > source_w:
        width, height = source_w, source_w / aspect
    if height > source_h:
        width, height = source_h * aspect, source_h
    x = min(max(0, crop['cx'] * source_w - width / 2), source_w - width)
    y = min(max(0, crop['cy'] * source_h - height / 2), source_h - height)
    return x, y, width, height


class SpanGraph:
    def __init__(self, frame, assets, start, end):
        self.frame, self.assets, self.start, self.count = frame, assets, start, end - start
        self.inputs, self.filters, self.labels = [], [], 0
        self.global_options = []

    def add(self, source, chain, outputs=1):
        names = []
        for _ in range(outputs):
            self.labels += 1
            names.append(f'[l{self.labels}]')
        self.filters.append(f'{source}{chain}{"".join(names)}')
        return names[0] if outputs == 1 else names

    def color(self, color, width, height):
        return self.add('', f'color=c={color}:s={width}x{height}:r={self.frame.rate},format=yuva444p,'
                            f'trim=end_frame={self.count},settb={self.frame.time_base},setpts=N')

    def overlay(self, lower, upper, x, y, extra=''):
        return self.add(lower + upper, f"overlay=x='{x}':y='{y}':format=yuv444{extra}")

    def source(self, media_id, cut, src_in, speed):
        """Frames of one source, one per output frame, starting where this span starts."""
        frame, count = self.frame, self.count
        index = sum(1 for argument in self.inputs if argument == '-i')
        if self.assets.is_image(media_id):
            path, _ = self.assets.image(media_id)
            self.inputs += ['-loop', '1', '-framerate', frame.rate, '-t', f'{frame.seconds(count + 1):.6f}', '-i', str(path)]
            prepare = ''
        else:
            first = src_in + frame.seconds(self.start - cut['seq_in']) * speed
            seek = max(0.0, first - SEEK_MARGIN)
            length = first - seek + frame.seconds(count) * speed + 1
            self.inputs += ['-ss', f'{seek:.6f}', '-t', f'{length:.6f}', '-i', self.assets.url(media_id)]
            prepare = (f"settb=AVTB,setpts='(PTS-{(first - seek) * 1e6:.3f})/{speed:.9f}-10',"
                       f'fps={frame.rate}:round=up:start_time=0,tpad=stop_mode=clone:stop={count},'
                       'setparams=colorspace=bt709,')
        return self.add(f'[{index}:v]', f'{prepare}trim=end_frame={count},settb={frame.time_base},setpts=N,{self.assets.to_yuv(media_id)}')

    def cover(self, stream, center):
        w, h = self.frame.w, self.frame.h
        return self.add(stream, f"crop=w='min(iw,ih*{w}/{h})':h='min(ih,iw*{h}/{w})':"
                                f"x='clip({center}*iw-ow/2,0,iw-ow)':y='(ih-oh)/2'")

    def contained(self, cut):
        motion = cut.get('motion') or {'scale': 1, 'pos': [0.5, 0.5]}
        stream = self.source(cut['media'], cut, seconds_of(cut['src_in_t']), cut['speed'])
        width = max(2, round(self.frame.w * motion['scale']))
        height = max(2, round(self.frame.h * motion['scale']))
        stream = self.add(stream, f'scale=w={width}:h={height}:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1')
        x = f'floor({motion["pos"][0] * self.frame.w:.3f}-w/2+0.5)'
        y = f'floor({motion["pos"][1] * self.frame.h:.3f}-h/2+0.5)'
        return stream, x, y

    def panel_picture(self, stream, cut, panel, media_id, width, height):
        source, rect = self.assets.size(media_id), panel['rect']
        x0, y0, w0, h0 = crop_box(panel['crop'], source, rect)
        if not panel.get('crop_to'):
            return self.add(stream, f'crop={max(1, round(w0))}:{max(1, round(h0))}:{round(x0)}:{round(y0)},'
                                    f'scale={width}:{height}:flags=lanczos,setsar=1')
        x1, y1, w1, h1 = crop_box(panel['crop_to'], source, rect)
        left, top = floor(min(x0, x1)), floor(min(y0, y1))
        span_w = min(source[0], ceil(max(x0 + w0, x1 + w1))) - left
        span_h = min(source[1], ceil(max(y0 + h0, y1 + h1))) - top
        progress = (f'clip((t*{self.frame.num}/{self.frame.den}+{self.start - cut["seq_in"]})/'
                    f'{max(1, cut["seq_out"] - cut["seq_in"] - 1)},0,1)')
        crop_w = f'({w0:.4f}+{w1 - w0:.4f}*{progress})'
        scaled = self.add(stream, f"crop={span_w}:{span_h}:{left}:{top},scale=w='{span_w}*{width}/{crop_w}':"
                                  f"h='{span_h}*{width}/{crop_w}':eval=frame:flags=bicubic,setsar=1")
        self.global_options = ['-filter_complex_threads', '1']
        x = f'-({x0 - left:.4f}+{x1 - x0:.4f}*{progress})*{width}/{crop_w}'
        y = f'-({y0 - top:.4f}+{y1 - y0:.4f}*{progress})*{width}/{crop_w}'
        return self.overlay(self.color('black@0.0', width, height), scaled, x, y, ':eval=frame')

    def arranged(self, cut):
        layout, frame = cut['layout'], self.frame
        panels = []
        for panel in layout['panels']:
            media_id = panel.get('media') or cut['media']
            src_in = seconds_of(panel.get('src_in_t') or cut['src_in_t'])
            panels.append((panel, media_id, self.source(media_id, cut, src_in, panel.get('speed') or cut['speed'])))
        background = layout.get('bg') or {'kind': 'none'}
        kind = background['kind']
        if kind == 'blur':
            panel, media_id, stream = panels[0]
            stream, spare = self.add(stream, 'split', outputs=2)
            panels[0] = (panel, media_id, stream)
            center = background.get('cx')
            center = panel['crop']['cx'] if center is None else center
            tone = {name: default if background.get(name) is None else background[name]
                    for name, default in BLUR_DEFAULTS.items()}
            sigma = tone['blur'] * max(frame.w, frame.h) / 1920
            canvas = self.add(self.cover(spare, center),
                              f'scale={max(2, frame.w // 4)}:{max(2, frame.h // 4)},format=yuv444p,gblur=sigma={sigma:.3f},'
                              f'scale={frame.w}:{frame.h},eq=brightness={tone["brightness"]}:saturation={tone["saturation"]},'
                              'setsar=1,format=yuva444p')
        elif kind == 'media':
            src_in = seconds_of(background.get('src_in_t') or {'num': 0, 'den': 1})
            center = background.get('cx')
            stream = self.source(background['media'], cut, src_in, 1)
            canvas = self.add(self.cover(stream, 0.5 if center is None else center),
                              f'scale={frame.w}:{frame.h}:flags=lanczos,setsar=1')
        else:
            canvas = self.color({'black': 'black', 'none': 'black@0.0'}[kind], frame.w, frame.h)
        for panel, media_id, stream in panels:
            x, y, w, h = panel['rect']
            left, top = round(x * frame.scale_x), round(y * frame.scale_y)
            width = max(1, round((x + w) * frame.scale_x) - left)
            height = max(1, round((y + h) * frame.scale_y) - top)
            picture = self.panel_picture(stream, cut, panel, media_id, width, height)
            if panel.get('flip'):
                picture = self.add(picture, 'hflip')
            canvas = self.overlay(canvas, picture, left, top)
        return canvas, '0', '0'

    def faded(self, stream, cut):
        steps = []
        opacity = cut.get('opacity', 1)
        if opacity < 1:
            steps.append(f"lut=c3='val*{opacity:.6f}'")
        fade_in, fade_out = cut.get('dissolve_in') or 0, cut.get('dissolve_out') or 0
        if fade_in or fade_out:
            length = cut['seq_out'] - cut['seq_in']
            steps.append(f'setpts=N+{self.start - cut["seq_in"]}')
            if fade_in:
                steps.append(f'fade=t=in:st=0:d={self.frame.seconds(fade_in):.9f}:alpha=1')
            if fade_out:
                steps.append(f'fade=t=out:st={self.frame.seconds(max(0, length - fade_out)):.9f}:'
                             f'd={self.frame.seconds(fade_out):.9f}:alpha=1')
            steps.append('setpts=N')
        return self.add(stream, ','.join(steps)) if steps else stream

    def arguments(self, cuts, output):
        canvas = self.color('black', self.frame.w, self.frame.h)
        for cut in cuts:
            stream, x, y = self.arranged(cut) if cut.get('layout') else self.contained(cut)
            canvas = self.overlay(canvas, self.faded(stream, cut), x, y)
        self.filters.append(f'{canvas}format=yuv420p,{SPAN_COLOUR}[v]')
        timescale = self.frame.num if self.frame.num >= 1000 else self.frame.num * 1000
        return ['-hide_banner', '-loglevel', 'error', '-y', *self.global_options, *self.inputs,
                '-filter_complex', ';'.join(self.filters),
                '-map', '[v]', '-frames:v', str(self.count), '-r', self.frame.rate, '-c:v', 'libx264',
                '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', '-video_track_timescale', str(timescale),
                '-an', str(output)]
