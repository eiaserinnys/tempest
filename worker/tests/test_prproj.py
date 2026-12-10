import base64
import gzip
import json
import struct

import pytest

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
            {'kind': 'audio', 'index': 1, 'muted': False, 'clips': [
                {**clip('m-one', 'file', 'a.mp4', 0, 1, 1, 2), 'level_db': None, 'muted': False}]}]},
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


def flatbuffer(root):
    data = bytearray(4)

    def write(node):
        while len(data) % 4:
            data.append(0)
        position = len(data)
        if isinstance(node, str):
            encoded = node.encode()
            data.extend(struct.pack('<I', len(encoded)) + encoded + b'\0')
        elif isinstance(node, list):
            data.extend(struct.pack('<I', len(node)) + bytes(4 * len(node)))
            for index, child in enumerate(node):
                link(position + 4 + 4 * index, child)
        else:
            slots = [4 + 4 * sorted(node).index(key) if key in node else 0 for key in range(max(node) + 1)]
            data.extend(struct.pack(f'<{2 + len(slots)}H', 4 + 2 * len(slots), 4 + 4 * len(node), *slots))
            while len(data) % 4:
                data.append(0)
            table = len(data)
            data.extend(struct.pack('<i', table - position) + bytes(4 * len(node)))
            for index, key in enumerate(sorted(node)):
                field, value = table + 4 + 4 * index, node[key]
                if isinstance(value, float):
                    data[field:field + 4] = struct.pack('<f', value)
                elif isinstance(value, int):
                    data[field:field + 4] = struct.pack('<I', value)
                else:
                    link(field, value)
            return table
        return position

    def link(field, child):
        data[field:field + 4] = struct.pack('<I', write(child) - field)

    link(0, root)
    return bytes(data)


def title_blob(text, font='Fake-Bold', size=200.0, align=None, leading=None):
    document = {0: [{0: text, 1: {1: size}}], 1: [font]}
    if align is not None:
        document[4] = align
    if leading is not None:
        document[6] = leading
    body = flatbuffer({0: document})
    return base64.b64encode(struct.pack('<II', len(body), 0) + bytes.fromhex('44332211') + body).decode()


def component(number, match, params, bypass=False):
    links = ''.join(reference('Param', n) for n, _ in params)
    flag = '<Bypass>true</Bypass>' if bypass else ''
    return (f'<VideoFilterComponent ObjectID="{number}"><Component><Params>{links}</Params>{flag}</Component>'
            f'<MatchName>{match}</MatchName></VideoFilterComponent>' + ''.join(body for _, body in params))


def value(number, identifier, start):
    return number, (f'<VideoComponentParam ObjectID="{number}"><ParameterID>{identifier}</ParameterID>'
                    f'<StartKeyframe>-91445760000000000,{start},0,0</StartKeyframe></VideoComponentParam>')


def title(number, hashed, blob, position='0.5:0.25', bypass=False):
    source = (number + 1, f'<ArbVideoComponentParam ObjectID="{number + 1}"><ParameterID>1</ParameterID>'
                          f'<StartKeyframeValue Encoding="base64" BinaryHash="{hashed}">{blob}</StartKeyframeValue>'
                          '</ArbVideoComponentParam>')
    return component(number, 'AE.ADBE Text', [source, value(number + 2, 3, position)], bypass)


def chain(number, components):
    links = ''.join(reference('Component', n) for n in components)
    return f'<VideoComponentChain ObjectID="{number}"><ComponentChain><Components>{links}</Components></ComponentChain></VideoComponentChain>'


def transition(number, start, end):
    return (f'<VideoTransitionTrackItem ObjectID="{number}"><TransitionTrackItem><TrackItem><Start>{start}</Start>'
            f'<End>{end}</End></TrackItem></TransitionTrackItem></VideoTransitionTrackItem>')


def dressed(xml, number, extra):
    return xml.replace(f'{reference("SubClip", number + 1)}</ClipTrackItem>',
                       f'{reference("SubClip", number + 1)}{extra}</ClipTrackItem>')


def titled_project():
    def owner(number):
        return f'<ComponentOwner>{reference("Components", number)}</ComponentOwner>'

    shot = dressed(item(100, 500, 'a.mp4', 0, TICK, 0, TICK), 100, owner(200) + reference('HeadTransition', 600))
    graphic = dressed(item(110, 501, '그래픽', 0, TICK, 0, TICK), 110, owner(201) + reference('TailTransition', 601))
    body = [
        sequence('seq', '가짜 편집', (10,)),
        group(10, ('v1', 'v2'), FRAME, rect='<FrameRect>0,0,2560,1440</FrameRect>'),
        track('v1', (100,)), track('v2', (110,)), shot, graphic,
        chain(200, (300,)), chain(201, (400, 410, 420, 430)),
        component(300, 'AE.ADBE Motion', [value(301, 1, '0.5:0.5'), value(302, 2, '50.'), value(303, 3, '50.'),
                                          value(304, 4, 'true')]),
        title(400, 'two-lines', title_blob('첫 줄\r둘째 줄', align=2, leading=-33.0)),
        title(410, 'hidden', title_blob('숨긴 글자'), bypass=True),
        title(420, 'shared', '', position='0.25:0.75'),
        title(430, 'empty', title_blob('')),
        title(440, 'shared', title_blob('해시로 찾은 글자', font='Other-Regular', size=80.0)),
        transition(600, 0, 6 * FRAME), transition(601, TICK - 9 * FRAME, TICK),
        media_source(500, 'm-shot'), media_source(501, 'm-made'),
        media('m-shot', 'D:\\one\\a.mp4', 'a.mp4', '<VideoStream ObjectRef="700"/>'),
        media('m-made', '1196574294', '그래픽'),
        '<VideoStream ObjectID="700"><FrameRect>0,0,1920,1080</FrameRect></VideoStream>',
    ]
    return gzip.compress(f'<?xml version="1.0" encoding="UTF-8"?><PremiereData Version="3">{"".join(body)}</PremiereData>'.encode())


def test_titles_motion_and_dissolves_are_read(server, run_worker):
    server.job('prproj_parse', {'source': server.add_blob('titles.prproj', titled_project())})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    shot, graphic = (track['clips'][0] for track in payload['result']['sequences'][0]['tracks'])
    assert shot['source_size'] == [1920, 1080]
    assert shot['motion'] == {'scale': 0.5, 'pos': [0.5, 0.5]}
    assert shot['head_ticks'] == 6 * FRAME and 'tail_ticks' not in shot and 'texts' not in shot
    assert graphic['tail_ticks'] == 9 * FRAME and 'head_ticks' not in graphic
    assert graphic['texts'] == [
        {'text': '첫 줄\n둘째 줄', 'font': 'Fake-Bold', 'size': 200.0, 'align': 2, 'leading': -33.0, 'pos': [0.5, 0.25]},
        {'text': '해시로 찾은 글자', 'font': 'Other-Regular', 'size': 80.0, 'align': 0, 'leading': 0.0, 'pos': [0.25, 0.75]},
    ]


def json_title_blob(document):
    body = json.dumps(document, ensure_ascii=False).encode('utf-16-le')
    return base64.b64encode(struct.pack('<Q', len(body)) + body + bytes(5)).decode()


def json_titled_project():
    def document(text, font, size, align, leading):
        return {'mTextParam': {'mAlignment': align, 'mLeading': leading, 'mStyleSheet': {
            'mText': text, 'mFontName': {'mParamValues': [[0, font]]}, 'mFontSize': {'mParamValues': [[0, size]]}}}}

    def graphic(number, chain_number, start):
        owner = f'<ComponentOwner>{reference("Components", chain_number)}</ComponentOwner>'
        return dressed(item(number, 500, '그래픽', start, start + TICK, 0, TICK), number, owner)

    body = [
        sequence('seq', '가짜 편집', (10,)),
        group(10, ('v1',), FRAME, rect='<FrameRect>0,0,2560,1440</FrameRect>'),
        track('v1', (100, 110, 120)),
        graphic(100, 200, 0), graphic(110, 210, TICK), graphic(120, 220, 2 * TICK),
        chain(200, (300,)), chain(210, (310,)), chain(220, (320,)),
        title(300, 'direct', json_title_blob(document('가짜 첫 줄\r가짜 둘째 줄', 'Sample-Bold', 123.45678, 2, -12.5))),
        title(310, 'shared-json', '', position='0.25:0.75'),
        title(320, 'missing', json_title_blob({'mTextParam': {'mStyleSheet': {'mText': '누락'}}})),
        title(330, 'shared-json', json_title_blob(document('다른 첫 줄\r다른 둘째 줄', 'Sample-Regular', 80.0, 0, 0.0))),
        media_source(500, 'm-made'), media('m-made', 'generated', '그래픽'),
    ]
    return gzip.compress(f'<?xml version="1.0" encoding="UTF-8"?><PremiereData Version="3">{"".join(body)}</PremiereData>'.encode())


def test_json_source_text_titles_are_read(server, run_worker):
    server.job('prproj_parse', {'source': server.add_blob('json-titles.prproj', json_titled_project())})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    direct, shared, missing = payload['result']['sequences'][0]['tracks'][0]['clips']
    assert direct['texts'] == [
        {'text': '가짜 첫 줄\n가짜 둘째 줄', 'font': 'Sample-Bold', 'size': 123.4568,
         'align': 2, 'leading': -12.5, 'pos': [0.5, 0.25]},
    ]
    assert shared['texts'] == [
        {'text': '다른 첫 줄\n다른 둘째 줄', 'font': 'Sample-Regular', 'size': 80.0,
         'align': 0, 'leading': 0.0, 'pos': [0.25, 0.75]},
    ]
    assert any('text could not be read' in warning for warning in missing['warnings'])


def volume(number, gain, muted=False):
    def param(identifier, name, stored):
        keyframe = f'<StartKeyframe>-91445760000000000,{stored},0,0,0,0,0,0</StartKeyframe>' if stored else ''
        current = f'<CurrentValue>{stored}</CurrentValue>' if stored else ''
        return (f'<AudioComponentParam ObjectID="{identifier}">{keyframe}{current}'
                f'<IsTimeVarying>false</IsTimeVarying><Name>{name}</Name></AudioComponentParam>')

    return (f'<AudioFilterComponent ObjectID="{number}"><AudioComponent><Component><Params>'
            f'<Param Index="0" ObjectRef="{number + 1}"/><Param Index="1" ObjectRef="{number + 2}"/>'
            '</Params></Component></AudioComponent><FilterMatchName>Internal Volume Stereo</FilterMatchName>'
            '</AudioFilterComponent>'
            + param(number + 1, 'Mute', 'true' if muted else None) + param(number + 2, 'Level', gain))


def mixed_project():
    def sound(number, start, end, component, transition_side=None):
        extra = f'<ComponentOwner>{reference("Components", component)}</ComponentOwner>'
        if transition_side:
            extra += reference(transition_side, 900)
        return dressed(item(number, 500, 'a.wav', start, end, 0, end - start, kind='Audio'), number, extra)

    def audio_chain(number, component):
        return (f'<AudioComponentChain ObjectID="{number}"><ComponentChain><Components>'
                f'<Component Index="0" ObjectRef="{component}"/></Components></ComponentChain></AudioComponentChain>')

    cut = 100 * FRAME
    body = [
        sequence('seq', '소리', (10, 11)),
        group(10, (), FRAME, rect='<FrameRect>0,0,2560,1440</FrameRect>'),
        group(11, ('a1',), 5292000, kind='Audio'),
        track('a1', (100, 110, 120), kind='Audio'),
        sound(100, 0, cut, 200, 'TailTransition'), sound(110, cut, 2 * cut, 210, 'HeadTransition'),
        sound(120, 2 * cut, 3 * cut, 220),
        audio_chain(200, 300), audio_chain(210, 310), audio_chain(220, 320),
        volume(300, 10 ** ((-8.39 - 15) / 20)), volume(310, 0.17782793939113617, muted=True),
        volume(320, 0.17782793939113617),
        f'<AudioTransitionTrackItem ObjectID="900"><TransitionTrackItem><TrackItem><Start>{cut - 4 * FRAME}</Start>'
        f'<End>{cut + 6 * FRAME}</End></TrackItem></TransitionTrackItem></AudioTransitionTrackItem>',
        media_source(500, 'm-sound', 'Audio'), media('m-sound', 'D:\\one\\a.wav', 'a.wav'),
    ]
    return gzip.compress(f'<?xml version="1.0" encoding="UTF-8"?><PremiereData Version="3">{"".join(body)}</PremiereData>'.encode())


def test_sound_levels_mutes_and_transitions_are_read(server, run_worker):
    server.job('prproj_parse', {'source': server.add_blob('sound.prproj', mixed_project())})
    run_worker()
    action, payload = server.wait()
    assert action == 'complete', payload
    assert payload['result']['parser_version'] == 3
    track, = payload['result']['sequences'][0]['tracks']
    lowered, silenced, untouched = track['clips']
    assert lowered['level_db'] == pytest.approx(-8.39, abs=0.01) and lowered['muted'] is False
    assert silenced['level_db'] is None and silenced['muted'] is True
    assert untouched['level_db'] is None and untouched['muted'] is False
    assert lowered['tail_ticks'] == 4 * FRAME and 'head_ticks' not in lowered
    assert silenced['head_ticks'] == 6 * FRAME and 'tail_ticks' not in silenced
    assert 'head_ticks' not in untouched and 'tail_ticks' not in untouched
