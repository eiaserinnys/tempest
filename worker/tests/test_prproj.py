import gzip

TICK = 254016000000
FRAME = 4237833600


def reference(tag, number, uid=False):
    return f'<{tag} {"ObjectURef" if uid else "ObjectRef"}="{number}"/>'


def media(uid, path, title, extra=''):
    return (f'<Media ObjectUID="{uid}"><FilePath>{path}</FilePath><Title>{title}</Title>'
            f'<ActualMediaFilePath>{path}</ActualMediaFilePath>{extra}</Media>')


def media_source(number, uid, kind='Video'):
    return f'<{kind}MediaSource ObjectID="{number}"><MediaSource>{reference("Media", uid, True)}</MediaSource></{kind}MediaSource>'


def item(number, source, name, start, end, in_point, out_point, kind='Video', clip_extra=''):
    start_tag = f'<Start>{start}</Start>' if start else ''
    in_tag = f'<InPoint>{in_point}</InPoint>' if in_point else ''
    return (f'<{kind}ClipTrackItem ObjectID="{number}"><ClipTrackItem><TrackItem>{start_tag}<End>{end}</End></TrackItem>'
            f'{reference("SubClip", number + 1)}</ClipTrackItem></{kind}ClipTrackItem>'
            f'<SubClip ObjectID="{number + 1}">{reference("Clip", number + 2)}<Name>{name}</Name></SubClip>'
            f'<{kind}Clip ObjectID="{number + 2}"><Clip>{reference("Source", source)}{in_tag}'
            f'<OutPoint>{out_point}</OutPoint>{clip_extra}</Clip></{kind}Clip>')


def track(uid, items, muted=False, kind='Video'):
    links = ''.join(f'<TrackItem Index="{i}" ObjectRef="{n}"/>' for i, n in enumerate(items))
    flag = '<IsMuted>true</IsMuted>' if muted else ''
    return (f'<{kind}ClipTrack ObjectUID="{uid}"><ClipTrack><Track>{flag}</Track>'
            f'<ClipItems><TrackItems>{links}</TrackItems></ClipItems>'
            f'<TransitionItems><TrackItems><TrackItem Index="0" ObjectRef="999"/></TrackItems></TransitionItems>'
            f'</ClipTrack></{kind}ClipTrack>')


def group(number, tracks, rate, kind='Video', rect=''):
    links = ''.join(f'<Track Index="{i}" ObjectURef="{uid}"/>' for i, uid in enumerate(tracks))
    return (f'<{kind}TrackGroup ObjectID="{number}"><TrackGroup><Tracks>{links}</Tracks><FrameRate>{rate}</FrameRate>'
            f'</TrackGroup>{rect}</{kind}TrackGroup>')


def sequence(uid, name, groups):
    links = ''.join(f'<TrackGroup Index="{i}"><First>x</First>{reference("Second", n)}</TrackGroup>' for i, n in enumerate(groups))
    return f'<Sequence ObjectUID="{uid}"><TrackGroups>{links}</TrackGroups><Name>{name}</Name></Sequence>'


def project():
    body = [
        sequence('seq-main', '본편', (10, 11)), sequence('seq-outer', '바깥', (12,)),
        group(10, ('v1', 'v2'), FRAME, rect='<FrameRect>0,0,2560,1440</FrameRect>'),
        group(11, ('a1',), 5292000, kind='Audio'),
        group(12, ('o1',), TICK // 25, rect='<FrameRect>0,0,1080,1920</FrameRect>'),
        track('v1', (100, 110, 120)), track('v2', (130,), muted=True),
        track('a1', (140,), kind='Audio'), track('o1', (150, 160)),
        item(100, 500, 'a.mp4', 0, TICK, 0, TICK),
        item(110, 501, 'a.mp4', TICK, 2 * TICK, 3 * TICK, 5 * TICK, clip_extra='<PlaybackSpeed>2</PlaybackSpeed>'),
        item(120, 502, '조정 레이어', 2 * TICK, 3 * TICK, 0, TICK, clip_extra='<Disabled>true</Disabled>'),
        item(130, 500, '이름 바꾼 클립', TICK, 4 * TICK, TICK, 4 * TICK),
        item(140, 503, 'a.mp4', 0, TICK, TICK, 2 * TICK, kind='Audio'),
        item(150, 504, '본편', 0, 2 * TICK, 0, 2 * TICK),
        item(160, 500, 'a.mp4', 2 * TICK, 3 * TICK, 0, TICK),
        media_source(500, 'm-one'), media_source(501, 'm-two'), media_source(502, 'm-made'),
        media_source(503, 'm-one', 'Audio'),
        '<VideoSequenceSource ObjectID="504"><SequenceSource>'
        f'{reference("Sequence", "seq-main", True)}</SequenceSource></VideoSequenceSource>',
        media('m-one', 'D:\\one\\a.mp4', 'a.mp4'), media('m-two', 'D:\\two\\a.mp4', 'a.mp4'),
        media('m-made', '1196574294', '조정 레이어', '<Infinite>true</Infinite>'),
        '<VideoTransitionTrackItem ObjectID="999"/>',
    ]
    return gzip.compress(f'<?xml version="1.0" encoding="UTF-8"?><PremiereData Version="3">{"".join(body)}</PremiereData>'.encode())


def clip(ref_id, ref_kind, name, start, end, in_point, out_point, speed=1, disabled=False):
    return {'ref_id': ref_id, 'ref_kind': ref_kind, 'name': name, 'start_ticks': start * TICK, 'end_ticks': end * TICK,
            'in_ticks': in_point * TICK, 'out_ticks': out_point * TICK, 'speed': speed, 'disabled': disabled}


def test_project_file_is_parsed_into_sequences_and_references(server, run_worker):
    server.job('prproj_parse', {'source': server.add_blob('edit.prproj', project())})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    result = payload['result']
    assert result['ticks_per_second'] == TICK
    assert result['sequences'] == [
        {'id': 'seq-main', 'name': '본편', 'w': 2560, 'h': 1440, 'frame_ticks': FRAME, 'length_ticks': 4 * TICK, 'tracks': [
            {'kind': 'video', 'index': 1, 'muted': False, 'clips': [
                clip('m-one', 'file', 'a.mp4', 0, 1, 0, 1),
                clip('m-two', 'file', 'a.mp4', 1, 2, 3, 5, speed=2),
                clip('m-made', 'generated', '조정 레이어', 2, 3, 0, 1, disabled=True)]},
            {'kind': 'video', 'index': 2, 'muted': True, 'clips': [clip('m-one', 'file', 'a.mp4', 1, 4, 1, 4)]},
            {'kind': 'audio', 'index': 1, 'muted': False, 'clips': [clip('m-one', 'file', 'a.mp4', 0, 1, 1, 2)]}]},
        {'id': 'seq-outer', 'name': '바깥', 'w': 1080, 'h': 1920, 'frame_ticks': TICK // 25, 'length_ticks': 3 * TICK, 'tracks': [
            {'kind': 'video', 'index': 1, 'muted': False, 'clips': [
                clip('seq-main', 'sequence', '본편', 0, 2, 0, 2),
                clip('m-one', 'file', 'a.mp4', 2, 3, 0, 1)]}]},
    ]
    assert result['refs'] == [
        {'ref_id': 'm-one', 'ref_kind': 'file', 'name': 'a.mp4', 'path': 'D:\\one\\a.mp4'},
        {'ref_id': 'm-two', 'ref_kind': 'file', 'name': 'a.mp4', 'path': 'D:\\two\\a.mp4'},
        {'ref_id': 'm-made', 'ref_kind': 'generated', 'name': '조정 레이어', 'path': None},
    ]
