from pathlib import Path

import opentimelineio as otio
import pytest

SNAPSHOT = Path(__file__).resolve().parents[2] / 'packages' / 'edit-doc' / 'tests' / 'fixtures' / 'premiere-export.xml'
FPS = 60000 / 1001


@pytest.fixture(scope='module')
def timeline():
    return otio.adapters.read_from_file(str(SNAPSHOT), adapter_name='fcp_xml')


def clips(track):
    return [child for child in track if isinstance(child, otio.schema.Clip)]


def frames(time):
    return round(time.value)


def span(track, clip):
    source, placed = clip.source_range, track.range_of_child(clip)
    return (frames(source.start_time), frames(source.duration)), (frames(placed.start_time), frames(placed.duration))


def named(timeline, kind, name, at):
    for track in timeline.tracks:
        if track.kind != kind:
            continue
        for clip in clips(track):
            if clip.name == name and frames(track.range_of_child(clip).start_time) == at:
                return track, clip
    raise AssertionError(f'{kind} clip {name} at {at} not found')


def test_track_counts(timeline):
    kinds = [track.kind for track in timeline.tracks]
    assert kinds.count('Video') == 4
    assert kinds.count('Audio') == 3
    assert all(abs(track.range_of_child(clip).start_time.rate - FPS) < 0.001 for track in timeline.tracks for clip in clips(track))


def test_slipped_cut_keeps_its_slipped_source_range(timeline):
    track, clip = named(timeline, 'Video', 'boss rush.mp4', 120)
    assert span(track, clip) == ((300, 120), (120, 120))


def test_plain_cuts_start_the_source_at_zero(timeline):
    track, clip = named(timeline, 'Video', 'boss rush.mp4', 0)
    assert span(track, clip) == ((0, 120), (0, 120))


def test_audio_clip_source_and_timeline_ranges(timeline):
    track, clip = named(timeline, 'Audio', 'theme.wav', 30)
    assert span(track, clip) == ((60, 300), (30, 300))


def test_slates_sit_on_their_slots(timeline):
    track, clip = named(timeline, 'Video', '슬레이트 KO: 오프닝', 0)
    assert span(track, clip) == ((0, 60), (0, 60))
    assert frames(track.range_of_child(named(timeline, 'Video', '슬레이트 KO: 끝', 180)[1]).duration) == 60


def test_beat_markers_are_read_on_the_timeline(timeline):
    markers = timeline.tracks.markers
    assert len(markers) == 14
    assert all(abs(marker.marked_range.start_time.rate - FPS) < 0.001 for marker in markers)
    assert [(marker.name, frames(marker.marked_range.start_time)) for marker in markers[:5]] == [('1.1', 0), ('1.2', 30), ('1.3', 60), ('1.4', 90), ('2.1', 120)]


TITLES = Path(__file__).resolve().parents[2] / 'packages' / 'edit-doc' / 'tests' / 'fixtures' / 'premiere-export-titles.xml'


def test_title_clips_are_read_and_references_point_at_pngs_under_media():
    timeline = otio.adapters.read_from_file(str(TITLES), adapter_name='fcp_xml')
    track, clip = named(timeline, 'Video', 'Hello', 10)
    assert span(track, clip) == ((0, 90), (10, 90))
    assert named(timeline, 'Video', 'Fading', 120)[1].source_range.duration.value == 80
    track, reference = named(timeline, 'Video', '참고 EN: Hello', 10)
    assert reference.media_reference.target_url.endswith('media/title-01-EN.png')
