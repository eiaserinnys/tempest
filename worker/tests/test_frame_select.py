import json
from pathlib import Path

import pytest

from tempest_worker import frame_select
from tempest_worker.frame_select import select_frame

FIXTURES = sorted((Path(__file__).resolve().parents[2] / 'fixtures' / 'frame_select').glob('*.json'))


@pytest.mark.parametrize('path', FIXTURES, ids=lambda path: path.stem)
def test_shared_fixture(path):
    fixture = json.loads(path.read_text(encoding='utf-8'))
    fps = fixture['fps']
    table = fixture.get('pts_table', {})
    timing = (fps['num'], fps['den'], table.get('pts'), table.get('time_base_num', 1), table.get('time_base_den', 1))
    for case in fixture['cases']:
        assert select_frame(case['t']['num'] / case['t']['den'], *timing) == case['frame'], case
    for case in fixture.get('inverse', []):
        assert abs(frame_select.frame_time(case['frame'], *timing) - case['t_sec']) <= 1e-9, case


def test_shared_fixtures_are_present():
    assert len(FIXTURES) >= 4


def test_cfr_frame_selection():
    assert [select_frame(t, 60, 1) for t in (0, 1 / 60, 0.5, 1.0)] == [0, 1, 30, 60]


def test_vfr_frame_selection():
    # pts_shift = [0.01, 0.11, 0.31, 0.41], nearest frame wins.
    pts = [0, 100, 300, 400]
    assert [select_frame(t, 10, 1, pts, 1, 1000) for t in (0, 0.10, 0.26, 0.44)] == [0, 1, 2, 3]
