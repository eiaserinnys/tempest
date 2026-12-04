"""Read MP4 sample timing tables using HTTP range requests.

Based on card2148's mp4pts.py; only the moov box and box headers are fetched.
Other formats fall back to ffprobe's presentation timestamps.
"""
import json
import struct
from urllib.request import Request, urlopen


def _range(url, start, length):
    request = Request(url, headers={'Range': f'bytes={start}-{start + length - 1}'})
    with urlopen(request, timeout=30) as response:
        if response.status != 206:
            raise ValueError('source does not support HTTP ranges')
        return response.read(length)


def _boxes(buf, start=0, end=None):
    end = len(buf) if end is None else end
    pos = start
    while pos + 8 <= end:
        size, kind = struct.unpack_from('>I4s', buf, pos)
        header = 8
        if size == 1:
            size = struct.unpack_from('>Q', buf, pos + 8)[0]
            header = 16
        elif size == 0:
            size = end - pos
        if size < header or pos + size > end:
            raise ValueError('invalid MP4 box')
        yield kind, pos + header, pos + size
        pos += size


def _find(buf, path):
    boxes = [(0, len(buf))]
    for kind in path:
        boxes = [(start, end) for a, b in boxes for name, start, end in _boxes(buf, a, b) if name == kind]
    return boxes


def mp4_pts(url):
    pos = 0
    while True:
        header = _range(url, pos, 16)
        size, kind = struct.unpack_from('>I4s', header)
        hlen = 8
        if size == 1:
            size = struct.unpack_from('>Q', header, 8)[0]
            hlen = 16
        if size < hlen:
            raise ValueError('invalid or missing moov')
        if kind == b'moov':
            moov = _range(url, pos + hlen, size - hlen)
            break
        pos += size
    for begin, end in _find(moov, [b'trak']):
        track = moov[begin:end]
        handler = _find(track, [b'mdia', b'hdlr'])
        if not handler or track[handler[0][0] + 8:handler[0][0] + 12] != b'vide':
            continue
        mdhd = _find(track, [b'mdia', b'mdhd'])[0][0]
        offset = 20 if track[mdhd] == 1 else 12
        scale = struct.unpack_from('>I', track, mdhd + offset)[0]
        stbl = [b'mdia', b'minf', b'stbl']
        stts = _find(track, stbl + [b'stts'])[0][0]
        count = struct.unpack_from('>I', track, stts + 4)[0]
        dts, current = [], 0
        for i in range(count):
            repeat, duration = struct.unpack_from('>II', track, stts + 8 + 8 * i)
            dts.extend(range(current, current + repeat * duration, duration))
            current += repeat * duration
        offsets = []
        ctts = _find(track, stbl + [b'ctts'])
        if ctts:
            start = ctts[0][0]
            fmt = '>Ii' if track[start] == 1 else '>II'
            count = struct.unpack_from('>I', track, start + 4)[0]
            for i in range(count):
                repeat, offset = struct.unpack_from(fmt, track, start + 8 + 8 * i)
                offsets.extend([offset] * repeat)
        else:
            offsets = [0] * len(dts)
        if len(offsets) != len(dts) or not dts:
            raise ValueError('invalid MP4 timing table')
        pts = sorted(d + o for d, o in zip(dts, offsets))
        first = pts[0]
        return {'time_base_num': 1, 'time_base_den': scale, 'pts': [p - first for p in pts]}
    raise ValueError('no video track')


def presentation_table(url, stream, execute):
    try:
        return mp4_pts(url)
    except (OSError, ValueError, IndexError, struct.error):
        data = json.loads(execute(['-v', 'error', '-select_streams', 'v:0', '-show_frames',
                                   '-show_entries', 'frame=best_effort_timestamp', '-of', 'json', url], probe=True))
        pts = [int(frame['best_effort_timestamp']) for frame in data['frames'] if 'best_effort_timestamp' in frame]
        if not pts:
            raise ValueError('no presentation timestamps')
        pts.sort()
        first = pts[0]
        num, den = map(int, stream['time_base'].split('/'))
        return {'time_base_num': num, 'time_base_den': den, 'pts': [p - first for p in pts]}
