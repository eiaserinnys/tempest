"""Read sequences, tracks, clips and media references from a Premiere project (gzip XML)."""
import gzip
import ntpath
import xml.etree.ElementTree as ET

from .prproj_layers import audio_layers, clip_layers

TICKS_PER_SECOND = 254016000000
PARSER_VERSION = 2
GROUP_KINDS = {'VideoTrackGroup': 'video', 'AudioTrackGroup': 'audio'}
SEQUENCE_SOURCES = ('VideoSequenceSource', 'AudioSequenceSource')


class Project:
    def __init__(self, root):
        self.root = root
        self.objects = {}
        for element in root:
            key = element.get('ObjectID') or element.get('ObjectUID')
            if key:
                self.objects[key] = element
        self.refs = {}
        self.hashed = None

    def blobs(self):
        if self.hashed is None:
            self.hashed = {element.get('BinaryHash'): element.text.strip() for element in self.root.iter()
                           if element.get('BinaryHash') and (element.text or '').strip()}
        return self.hashed

    def source_size(self, source):
        stream = self.follow(self.follow(source, 'MediaSource/Media'), 'VideoStream')
        rect = stream.findtext('FrameRect') if stream is not None else None
        if not rect:
            return None
        left, top, right, bottom = map(int, rect.split(','))
        return [right - left, bottom - top] if right > left and bottom > top else None

    def follow(self, element, path):
        link = element.find(path) if element is not None else None
        if link is None:
            return None
        return self.objects.get(link.get('ObjectRef') or link.get('ObjectURef'))

    def reference(self, source, clip_name):
        if source is not None and source.tag in SEQUENCE_SOURCES:
            sequence = self.follow(source, 'SequenceSource/Sequence')
            if sequence is not None:
                return sequence.get('ObjectUID'), 'sequence', sequence.findtext('Name') or clip_name
        media = self.follow(source, 'MediaSource/Media')
        if media is None:
            return None, 'generated', clip_name
        path = media.findtext('ActualMediaFilePath') or media.findtext('FilePath') or ''
        is_file = '/' in path or '\\' in path
        kind = 'file' if is_file else 'generated'
        name = ntpath.basename(path) if is_file else media.findtext('Title') or clip_name
        ref_id = media.get('ObjectUID') or path or None
        if ref_id:
            self.refs.setdefault(ref_id, {'ref_id': ref_id, 'ref_kind': kind, 'name': name,
                                          'path': path if is_file else None})
        return ref_id, kind, name

    def clip(self, item, track_kind):
        placement = item.find('ClipTrackItem/TrackItem')
        sub = self.follow(item, 'ClipTrackItem/SubClip')
        clip = self.follow(sub, 'Clip')
        source = self.follow(clip, 'Clip/Source')
        ref_id, kind, name = self.reference(source, (sub.findtext('Name') if sub is not None else None) or '')

        def number(element, path):
            return int((element.findtext(path) if element is not None else None) or 0)

        disabled = (clip.findtext('Clip/Disabled') if clip is not None else None) or item.findtext('.//Disabled')
        speed = (clip.findtext('Clip/PlaybackSpeed') if clip is not None else None) or 1
        result = {'ref_id': ref_id, 'ref_kind': kind, 'name': name,
                  'start_ticks': number(placement, 'Start'), 'end_ticks': number(placement, 'End'),
                  'in_ticks': number(clip, 'Clip/InPoint'), 'out_ticks': number(clip, 'Clip/OutPoint'),
                  'speed': float(speed), 'disabled': disabled == 'true'}
        if track_kind == 'video':
            size = self.source_size(source) if kind == 'file' else None
            if size:
                result['source_size'] = size
            result.update(clip_layers(self, item, name, kind, result['start_ticks'], result['end_ticks']))
        else:
            result.update(audio_layers(self, item, result['start_ticks'], result['end_ticks']))
        return result

    def sequence(self, element):
        width = height = frame_ticks = 0
        tracks = []
        for link in element.findall('TrackGroups/TrackGroup'):
            group = self.follow(link, 'Second')
            if group is None or group.tag not in GROUP_KINDS:
                continue
            if group.tag == 'VideoTrackGroup':
                left, top, right, bottom = map(int, group.findtext('FrameRect').split(','))
                width, height = right - left, bottom - top
                frame_ticks = int(group.findtext('TrackGroup/FrameRate'))
            for entry in group.findall('TrackGroup/Tracks/Track'):
                track = self.objects[entry.get('ObjectURef') or entry.get('ObjectRef')]
                items = (self.objects.get(item.get('ObjectRef') or item.get('ObjectURef'))
                         for item in track.findall('ClipTrack/ClipItems/TrackItems/TrackItem'))
                tracks.append({'kind': GROUP_KINDS[group.tag], 'index': int(entry.get('Index')) + 1,
                               'muted': track.findtext('.//IsMuted') == 'true',
                               'clips': [self.clip(item, GROUP_KINDS[group.tag]) for item in items if item is not None]})
        length = max((clip['end_ticks'] for track in tracks for clip in track['clips']), default=0)
        return {'id': element.get('ObjectUID'), 'name': element.findtext('Name') or '', 'w': width, 'h': height,
                'frame_ticks': frame_ticks, 'length_ticks': length, 'tracks': tracks}


def parse_file(path):
    with gzip.open(path, 'rb') as stream:
        project = Project(ET.parse(stream).getroot())
    sequences = [project.sequence(element) for element in project.root.findall('Sequence')]
    return {'parser_version': PARSER_VERSION, 'ticks_per_second': TICKS_PER_SECOND, 'sequences': sequences, 'refs': list(project.refs.values())}


def parse_job(ctx):
    path = ctx.download(ctx.job['inputs']['source'], ctx.directory / 'project.prproj')
    return parse_file(path)
